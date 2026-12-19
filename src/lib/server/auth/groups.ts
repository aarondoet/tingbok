/**
 * The users' groups at the identity provider: a snapshot per user in the database, written at
 * every sign-in and refreshed by the app itself once it is older than the refresh interval
 * (ADR 0023). Groups are never copied into the better-auth session; the request handle reads the
 * snapshot for every request (`event.locals.user.groups`), and only the permission policy may look
 * at it.
 *
 * A refresh is claimed by a compare-and-set on `user_group_sync` that sets a lease
 * (`refreshing_until`): concurrent requests and instances refresh once, and a rotating refresh
 * token is never used twice. No connection is held and no transaction is open during the provider
 * call; the lease outlasts the call's timeout and ends on its own if the instance dies. Requests
 * that find a refresh in flight use the stored snapshot. After a failed attempt, `retry_after`
 * holds further attempts back, so an unreachable provider is not asked again by every request.
 */
import { and, eq, isNull, lte, notInArray, or } from "drizzle-orm";
import {
	decryptOAuthToken,
	refreshAccessTokenRequest,
	setTokenUtil,
} from "better-auth/oauth2";
import type { GroupsConfig } from "../config.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
	account,
	group,
	session,
	user,
	userGroup,
	userGroupSync,
} from "../db/schema/index.ts";
import { serverFetch } from "../http/fetch.ts";
import { type Logger, logger } from "../log.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	type Claims,
	type GroupsClaim,
	groupsFromClaims,
	type Profile,
	profileFromClaims,
} from "./claims.ts";
import { auditGroupsChanged } from "../audit/core.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { hookUserEvents, type UserEvents, type UserField } from "./events.ts";
import {
	claimsFrom,
	type Provider,
	ProviderUnavailableError,
	TokenError,
} from "./provider.ts";

/** The provider id of the account whose tokens carry the groups (better-auth's `providerId`). */
export const GROUPS_PROVIDER_ID = "oidc";

/** How long the token request of a refresh may take, in milliseconds. */
export const REFRESH_TIMEOUT_MS = 10_000;

/** How much longer than the token request a refresh's lease lasts, for the database writes. */
export const LEASE_MARGIN_MS = 5_000;

/** The longest pause between attempts while the provider fails, in seconds. */
export const MAX_RETRY_SECONDS = 60;

/** A user's current groups. */
export type GroupSet = ReadonlySet<string>;

/** What a request finds: the user's groups, or that their sessions have just ended. */
export type CurrentGroups =
	| { kind: "groups"; groups: GroupSet }
	| { kind: "ended"; reason: "rejected" | "expired" };

/** Encrypts and decrypts the tokens stored in `account`, as better-auth does. */
export type TokenCipher = {
	encrypt(token: string): Promise<string>;
	decrypt(token: string): Promise<string>;
};

/** The client settings the token request needs (the same as signing in). */
export type ClientSettings = { clientId: string; clientSecret: string };

export type GroupsOptions = {
	db: Database;
	config: GroupsConfig;
	client: ClientSettings;
	provider: Provider;
	cipher: TokenCipher;
	events?: UserEvents;
	clock?: () => Temporal.Instant;
	log?: Pick<Logger, "info" | "warn" | "error">;
	/** The HTTP client of the token request, injectable for tests. */
	fetch?: typeof serverFetch;
	refreshTimeoutMs?: number;
};

export type Groups = ReturnType<typeof createGroups>;

/** A cipher from better-auth's context, so stored tokens stay readable to better-auth. */
export function tokenCipher(context: () => Promise<object>): TokenCipher {
	// better-auth's helpers read only its options and secrets from the context; its generic
	// context type does not match the one of a configured instance.
	const ctx = async () =>
		(await context()) as Parameters<typeof setTokenUtil>[1];
	return {
		encrypt: async (token) => (await setTokenUtil(token, await ctx()))!,
		decrypt: async (token) => decryptOAuthToken(token, await ctx()),
	};
}

/** The result of the token request: new tokens, a rejection (`invalid_grant`), or a failure. */
type Refreshed =
	| {
			kind: "tokens";
			accessToken: string;
			refreshToken: string | undefined;
			idToken: string | undefined;
			accessTokenExpiresAt: Temporal.Instant | undefined;
			refreshTokenExpiresAt: Temporal.Instant | undefined;
	  }
	| { kind: "rejected"; reason: string }
	| { kind: "failed"; reason: string };

/** The stored snapshot and the state of its refresh. */
type Snapshot = {
	groups: GroupSet;
	refreshedAt: Temporal.Instant | null;
	refreshingUntil: Temporal.Instant | null;
	retryAfter: Temporal.Instant | null;
};

export function createGroups({
	db,
	config,
	client,
	provider,
	cipher,
	events = hookUserEvents(hookEngine.core),
	clock = () => Temporal.Now.instant(),
	log = logger,
	fetch = serverFetch,
	refreshTimeoutMs = REFRESH_TIMEOUT_MS,
}: GroupsOptions) {
	const interval = Temporal.Duration.from({
		seconds: config.refreshIntervalSeconds,
	});
	const maxAge = Temporal.Duration.from({ seconds: config.maxAgeSeconds });
	const lease = Temporal.Duration.from({
		milliseconds: refreshTimeoutMs + LEASE_MARGIN_MS,
	});
	const retry = Temporal.Duration.from({
		seconds: Math.min(config.refreshIntervalSeconds, MAX_RETRY_SECONDS),
	});

	/** Whether `refreshedAt` lies more than `age` before `now`. */
	const olderThan = (
		refreshedAt: Temporal.Instant | null,
		age: Temporal.Duration,
		now: Temporal.Instant,
	) =>
		refreshedAt === null ||
		Temporal.Instant.compare(refreshedAt.add(age), now) <= 0;

	/** Whether `instant` is set and still ahead of `now`. */
	const ahead = (instant: Temporal.Instant | null, now: Temporal.Instant) =>
		instant !== null && Temporal.Instant.compare(instant, now) > 0;

	/** The user's snapshot and its sync state (all null: never synced). */
	async function read(userId: string): Promise<Snapshot> {
		const found = await db.query.user.findFirst({
			where: { id: userId },
			columns: { id: true },
			with: { groups: { columns: { name: true } }, groupSync: true },
		});
		return {
			groups: new Set(found?.groups.map(({ name }) => name)) as GroupSet,
			refreshedAt: found?.groupSync?.refreshedAt ?? null,
			refreshingUntil: found?.groupSync?.refreshingUntil ?? null,
			retryAfter: found?.groupSync?.retryAfter ?? null,
		};
	}

	/** The user's account at the provider (tokens encrypted). */
	function accountOf(userId: string) {
		return db.query.account.findFirst({
			where: { userId, providerId: GROUPS_PROVIDER_ID },
		});
	}

	/** `column` equals `value`, where null equals null. */
	const matches = (
		column: typeof userGroupSync.refreshedAt,
		value: Temporal.Instant | null,
	) => (value === null ? isNull(column) : eq(column, value));

	/**
	 * Marks the snapshot as synced at `now` in `tx`. At sign-in (`claim` undefined) always; for a
	 * refresh only while its claim holds (the lease is still this refresh's, and nobody synced since
	 * `seen`). Returns whether it was marked, and whether this is the user's first snapshot.
	 */
	async function markSynced(
		tx: Transaction,
		userId: string,
		now: Temporal.Instant,
		claim?: { seen: Temporal.Instant | null; until: Temporal.Instant },
	): Promise<{ marked: boolean; created: boolean }> {
		const synced = { refreshedAt: now, retryAfter: null, redeemingSince: null };
		const returning = { userId: userGroupSync.userId };
		if (claim) {
			const updated = await tx
				.update(userGroupSync)
				.set({ ...synced, refreshingUntil: null })
				.where(
					and(
						eq(userGroupSync.userId, userId),
						eq(userGroupSync.refreshingUntil, claim.until),
						matches(userGroupSync.refreshedAt, claim.seen),
					),
				)
				.returning(returning);
			return { marked: updated.length > 0, created: claim.seen === null };
		}
		// The first snapshot is the one that finds no row, or a row never synced (a claim made
		// before the first sign-in sync). Row locks serialize concurrent sign-ins: one creates.
		const inserted = await tx
			.insert(userGroupSync)
			.values({ userId, ...synced })
			.onConflictDoNothing()
			.returning(returning);
		if (inserted.length > 0) return { marked: true, created: true };
		const first = await tx
			.update(userGroupSync)
			.set(synced)
			.where(
				and(
					eq(userGroupSync.userId, userId),
					isNull(userGroupSync.refreshedAt),
				),
			)
			.returning(returning);
		if (first.length > 0) return { marked: true, created: true };
		await tx
			.update(userGroupSync)
			.set(synced)
			.where(eq(userGroupSync.userId, userId));
		return { marked: true, created: false };
	}

	/**
	 * Writes the user's memberships in `tx`: the group rows and the user's links to them. Emits
	 * `user.created` with the first snapshot of a user and `group.changed` when the set changed.
	 */
	async function writeMemberships(
		tx: Transaction,
		userId: string,
		groups: readonly string[],
		now: Temporal.Instant,
		created: boolean,
	) {
		const before = await tx.query.user.findFirst({
			where: { id: userId },
			columns: { name: true, email: true, locale: true, username: true },
			with: { groups: { columns: { name: true } } },
		});
		const previous = new Set(before!.groups.map(({ name }) => name));
		const next = [...new Set(groups)].sort();
		// Sorted, so concurrent snapshots lock the group rows in the same order.
		const rows =
			next.length === 0
				? []
				: await tx
						.insert(group)
						.values(
							next.map((name) => ({ name, firstSeenAt: now, lastSeenAt: now })),
						)
						.onConflictDoUpdate({
							target: group.name,
							set: { lastSeenAt: now },
						})
						.returning({ id: group.id });
		const ids = rows.map(({ id }) => id);
		await tx
			.delete(userGroup)
			.where(
				and(
					eq(userGroup.userId, userId),
					ids.length === 0 ? undefined : notInArray(userGroup.groupId, ids),
				),
			);
		if (ids.length > 0) {
			await tx
				.insert(userGroup)
				.values(ids.map((groupId) => ({ userId, groupId })))
				.onConflictDoNothing();
		}

		if (created) {
			const { name, email, locale, username } = before!;
			await events.userCreated(tx, {
				userId,
				name,
				email,
				locale,
				...(username === null ? {} : { username }),
			});
		}
		const added = next.filter((name) => !previous.has(name));
		const removed = [...previous].filter((name) => !next.includes(name)).sort();
		if (added.length > 0 || removed.length > 0) {
			await auditGroupsChanged(
				tx,
				{ userId, before: [...previous], after: next },
				() => now,
			);
			await events.groupChanged(tx, { userId, groups: next, added, removed });
		}
	}

	/**
	 * Brings the user's name, email and username in line with the provider. Returns the fields
	 * that changed. An email address another user already has is kept unchanged and logged.
	 */
	async function updateProfile(
		tx: Transaction,
		userId: string,
		profile: Profile,
		now: Temporal.Instant,
	): Promise<UserField[]> {
		const current = (await tx.query.user.findFirst({
			where: { id: userId },
			columns: { name: true, email: true, username: true },
		}))!;
		const changes: Partial<typeof user.$inferInsert> = {};
		if (profile.name !== undefined && profile.name !== current.name) {
			changes.name = profile.name;
		}
		if (profile.email !== undefined && profile.email !== current.email) {
			const taken = await tx.query.user.findFirst({
				where: { email: profile.email, id: { ne: userId } },
				columns: { id: true },
			});
			if (taken) {
				log.warn(
					{ userId },
					"The provider sent an email address that another user already has; the user's address stays unchanged",
				);
			} else changes.email = profile.email;
		}
		if ((profile.username ?? null) !== current.username) {
			changes.username = profile.username ?? null;
		}
		const changed = Object.keys(changes) as UserField[];
		if (changed.length > 0) {
			await tx
				.update(user)
				.set({ ...changes, updatedAt: dateFromInstant(now) })
				.where(eq(user.id, userId));
		}
		return changed;
	}

	/**
	 * Writes a synced snapshot in `tx`: the profile (from the ID token's claims, when there are
	 * any), then the memberships. Emits `user.updated` for a changed profile of a known user. For a
	 * refresh, writes nothing when its claim no longer holds; returns whether it wrote.
	 */
	async function writeSnapshot(
		tx: Transaction,
		userId: string,
		groups: readonly string[],
		profileClaims: Claims | undefined,
		now: Temporal.Instant,
		claim?: { seen: Temporal.Instant | null; until: Temporal.Instant },
	): Promise<boolean> {
		const { marked, created } = await markSynced(tx, userId, now, claim);
		if (!marked) return false;
		const changed = profileClaims
			? await updateProfile(tx, userId, profileFromClaims(profileClaims), now)
			: [];
		if (changed.length > 0 && !created) {
			await events.userUpdated(tx, { userId, changed });
		}
		await writeMemberships(tx, userId, groups, now, created);
		return true;
	}

	/** The claims of `source` in the account's tokens; a token that cannot be used yields none. */
	async function claimsOf(
		tokens: { accessToken: string; idToken: string | undefined },
		subject: string,
	): Promise<Claims | undefined> {
		try {
			return await claimsFrom(provider, config.source, tokens, subject);
		} catch (error) {
			if (!(error instanceof TokenError)) throw error;
			log.error({ err: error }, `The groups cannot be read: ${error.message}`);
			return undefined;
		}
	}

	/** The verified claims of an ID token, for the profile; none when it cannot be verified. */
	function profileClaimsOf(idToken: string | undefined, subject: string) {
		return idToken
			? provider.verify(idToken, "id_token", subject).catch(() => undefined)
			: Promise.resolve(undefined);
	}

	/** The groups claim, logging why it is missing. */
	function groupsOf(
		claims: Claims | undefined,
		userId: string,
	): GroupsClaim & { groups?: string[] } {
		const claim: GroupsClaim = claims
			? groupsFromClaims(claims, config.claim)
			: { kind: "missing", reason: "malformed" };
		if (claim.kind === "missing" && claims) {
			log.warn(
				{
					userId,
					claim: config.claim,
					source: config.source,
					reason: claim.reason,
				},
				claim.reason === "overage"
					? "The provider replaced the groups claim by a reference (group overage), which is not supported: the user has no groups"
					: `The provider sent no usable groups claim "${config.claim}" in the ${config.source}: the user has no groups`,
			);
		}
		return claim;
	}

	/**
	 * At sign-in (after better-auth stored the account's tokens): brings the profile in line with
	 * the ID token and writes the snapshot from the configured source, in one transaction. Returns
	 * the groups claim, so that a missing one can be explained to the user. A token whose groups
	 * cannot be read (not a JWT, a bad signature) counts as a missing claim: the user gets no groups.
	 * When the provider cannot be reached, nothing is written and this throws; the next request
	 * refreshes.
	 */
	async function syncAtSignIn(userId: string): Promise<GroupsClaim> {
		const found = await accountOf(userId);
		if (!found?.accessToken) {
			log.error({ userId }, "Signed in without an access token");
			return { kind: "missing", reason: "absent" };
		}
		const tokens = {
			accessToken: await cipher.decrypt(found.accessToken),
			idToken: found.idToken ?? undefined,
		};
		const claims = await claimsOf(tokens, found.accountId);
		const profileClaims = await profileClaimsOf(
			tokens.idToken,
			found.accountId,
		);
		const claim = groupsOf(claims, userId);
		const now = clock();
		await db.transaction((tx) =>
			writeSnapshot(
				tx,
				userId,
				claim.kind === "groups" ? claim.groups : [],
				profileClaims,
				now,
			),
		);
		return claim;
	}

	/** Ends every session of the user (they share the account's refresh token). */
	async function endSessions(userId: string) {
		await db.delete(session).where(eq(session.userId, userId));
	}

	/** The token request, cancelled after `refreshTimeoutMs`; classifies the answer. */
	async function redeem(refreshToken: string): Promise<Refreshed> {
		try {
			const tokenEndpoint = await provider.tokenEndpoint();
			const { body, headers } = await refreshAccessTokenRequest({
				refreshToken,
				options: {
					clientId: client.clientId,
					clientSecret: client.clientSecret,
				},
				tokenEndpoint,
			});
			const response = await fetch(tokenEndpoint, {
				method: "POST",
				body,
				headers,
				timeoutMs: refreshTimeoutMs,
			});
			const data = (await response.json().catch(() => ({}))) as Record<
				string,
				unknown
			>;
			if (!response.ok) {
				if (data.error === "invalid_grant") {
					return { kind: "rejected", reason: "invalid_grant" };
				}
				return {
					kind: "failed",
					reason: `the provider answered ${response.status}: ${String(data.error)}`,
				};
			}
			if (typeof data.access_token !== "string" || data.access_token === "") {
				return { kind: "failed", reason: "the answer has no access token" };
			}
			const now = clock();
			const expiry = (seconds: unknown) =>
				typeof seconds === "number" ? now.add({ seconds }) : undefined;
			const text = (value: unknown) =>
				typeof value === "string" ? value : undefined;
			return {
				kind: "tokens",
				accessToken: data.access_token,
				refreshToken: text(data.refresh_token),
				idToken: text(data.id_token),
				accessTokenExpiresAt: expiry(data.expires_in),
				refreshTokenExpiresAt: expiry(data.refresh_token_expires_in),
			};
		} catch (error) {
			return { kind: "failed", reason: (error as Error).message };
		}
	}

	/** Gives up this refresh's lease; after a failure, holds attempts back for a while. */
	async function release(
		userId: string,
		until: Temporal.Instant,
		retryAfter: Temporal.Instant | null,
	) {
		await db
			.update(userGroupSync)
			.set({ refreshingUntil: null, redeemingSince: null, retryAfter })
			.where(
				and(
					eq(userGroupSync.userId, userId),
					eq(userGroupSync.refreshingUntil, until),
				),
			);
	}

	/**
	 * Claims the refresh of the snapshot seen as `seen`: sets the lease if nobody synced since, no
	 * refresh is in flight and no retry pause runs. Returns the lease's end, or undefined.
	 */
	async function claimRefresh(
		userId: string,
		seen: Temporal.Instant | null,
		now: Temporal.Instant,
	): Promise<Temporal.Instant | undefined> {
		// Milliseconds, so the stored lease compares equal to this value.
		const until = now
			.add(lease)
			.round({ smallestUnit: "millisecond", roundingMode: "floor" });
		// The claim records that a redemption may start with it: a lease that ends without a release
		// (the holder stalled or died) is not taken over, because the holder may already have
		// rotated the refresh token, and a second redemption would revoke it at the provider.
		const claimed = await db
			.insert(userGroupSync)
			.values({
				userId,
				refreshedAt: null,
				refreshingUntil: until,
				redeemingSince: now,
			})
			.onConflictDoUpdate({
				target: userGroupSync.userId,
				set: { refreshingUntil: until, redeemingSince: now },
				setWhere: and(
					matches(userGroupSync.refreshedAt, seen),
					isNull(userGroupSync.redeemingSince),
					or(
						isNull(userGroupSync.refreshingUntil),
						lte(userGroupSync.refreshingUntil, now),
					),
					or(
						isNull(userGroupSync.retryAfter),
						lte(userGroupSync.retryAfter, now),
					),
				),
			})
			.returning({ userId: userGroupSync.userId });
		return claimed.length > 0 ? until : undefined;
	}

	/** Ends the sessions because the snapshot passed the hard maximum. */
	async function expire(
		userId: string,
		reason: string,
	): Promise<CurrentGroups> {
		log.warn(
			{ userId, reason },
			"The groups could not be refreshed and have passed GROUPS_MAX_AGE_SECONDS: ending the user's sessions",
		);
		await endSessions(userId);
		return { kind: "ended", reason: "expired" };
	}

	/**
	 * The groups of a snapshot that this request does not refresh: it is fresh, a refresh is in
	 * flight elsewhere (its result decides), or attempts are held back after a failure (then the
	 * snapshot may be used up to the hard maximum).
	 */
	async function withoutRefresh(
		userId: string,
		snapshot: Snapshot,
		now: Temporal.Instant,
	): Promise<CurrentGroups> {
		if (
			!ahead(snapshot.refreshingUntil, now) &&
			olderThan(snapshot.refreshedAt, maxAge, now)
		) {
			return expire(userId, "the provider failed at the last attempt");
		}
		return { kind: "groups", groups: snapshot.groups };
	}

	/** Refreshes the snapshot under the claim that ends at `until`. */
	async function refresh(
		userId: string,
		snapshot: Snapshot,
		until: Temporal.Instant,
		accountId: string,
		encryptedRefreshToken: string | null,
	): Promise<CurrentGroups> {
		const seen = snapshot.refreshedAt;
		const result: Refreshed = encryptedRefreshToken
			? await redeem(await cipher.decrypt(encryptedRefreshToken))
			: { kind: "rejected", reason: "no refresh token is stored" };
		const now = clock();

		if (result.kind === "rejected") {
			log.info(
				{ userId, reason: result.reason },
				"The provider rejected the refresh: ending the user's sessions",
			);
			await endSessions(userId);
			await release(userId, until, null);
			return { kind: "ended", reason: "rejected" };
		}

		let failure = result.kind === "failed" ? result.reason : undefined;
		if (result.kind === "tokens") {
			let claims: Claims | undefined;
			let profileClaims: Claims | undefined;
			let unexpected: unknown;
			try {
				claims = await claimsOf(result, accountId);
				profileClaims = await profileClaimsOf(result.idToken, accountId);
			} catch (error) {
				if (error instanceof ProviderUnavailableError) failure = error.message;
				else unexpected = error;
			}
			// The provider may have rotated the refresh token: store the new tokens in any case.
			await db.transaction(async (tx) => {
				await tx
					.update(account)
					.set({
						accessToken: await cipher.encrypt(result.accessToken),
						...(result.refreshToken
							? { refreshToken: await cipher.encrypt(result.refreshToken) }
							: {}),
						...(result.idToken ? { idToken: result.idToken } : {}),
						accessTokenExpiresAt: result.accessTokenExpiresAt
							? dateFromInstant(result.accessTokenExpiresAt)
							: null,
						...(result.refreshTokenExpiresAt
							? {
									refreshTokenExpiresAt: dateFromInstant(
										result.refreshTokenExpiresAt,
									),
								}
							: {}),
						updatedAt: dateFromInstant(now),
					})
					.where(
						and(
							eq(account.userId, userId),
							eq(account.providerId, GROUPS_PROVIDER_ID),
						),
					);
				if (failure === undefined && unexpected === undefined) {
					const claim = groupsOf(claims, userId);
					await writeSnapshot(
						tx,
						userId,
						claim.kind === "groups" ? claim.groups : [],
						profileClaims,
						now,
						{ seen, until },
					);
				}
			});
			if (unexpected !== undefined) {
				await release(userId, until, null);
				throw unexpected;
			}
		}

		if (failure !== undefined) {
			await release(userId, until, now.add(retry));
			if (olderThan(seen, maxAge, now)) return expire(userId, failure);
			log.warn(
				{ userId, reason: failure },
				"The groups could not be refreshed: keeping the last ones until GROUPS_MAX_AGE_SECONDS",
			);
			return { kind: "groups", groups: snapshot.groups };
		}
		return { kind: "groups", groups: (await read(userId)).groups };
	}

	/**
	 * The user's current groups for a request: the snapshot, refreshed first when it is older than
	 * `within` (default: the refresh interval) and this request wins the claim. A request that loses
	 * it decides on what the winner left: a refresh in flight, a fresh snapshot or a retry pause.
	 * A collaboration connection's heartbeat passes a shorter age, so that a removed group is seen
	 * within one refresh interval (SPEC §6.6).
	 */
	async function current(
		userId: string,
		within: Temporal.Duration = interval,
	): Promise<CurrentGroups> {
		const snapshot = await read(userId);
		const now = clock();
		if (!olderThan(snapshot.refreshedAt, within, now)) {
			return { kind: "groups", groups: snapshot.groups };
		}
		const until = await claimRefresh(userId, snapshot.refreshedAt, now);
		if (until === undefined) {
			return withoutRefresh(userId, await read(userId), now);
		}
		// Read after the claim: the previous refresh may have stored a rotated refresh token.
		const found = await accountOf(userId);
		if (!found) {
			log.warn({ userId }, "No account at the provider: ending the sessions");
			await endSessions(userId);
			await release(userId, until, null);
			return { kind: "ended", reason: "rejected" };
		}
		return refresh(
			userId,
			snapshot,
			until,
			found.accountId,
			found.refreshToken,
		);
	}

	/**
	 * A background run for one user (queued by the sweep, `background-refresh.ts`): refreshes the
	 * snapshot when it is due, and only while the user still has an unexpired session. A user
	 * whose sessions have ended since the sweep is skipped.
	 */
	async function backgroundRefresh(userId: string): Promise<void> {
		const live = await db.query.session.findFirst({
			where: { userId, expiresAt: { gt: dateFromInstant(clock()) } },
			columns: { id: true },
		});
		if (live) await current(userId);
	}

	return {
		current,
		backgroundRefresh,
		syncAtSignIn,
		/** The snapshot as stored, without refreshing (tests, diagnostics). */
		read,
	};
}
