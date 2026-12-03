/**
 * The users' groups at the identity provider: a snapshot per user in the database, written at
 * every sign-in and refreshed by the app itself once it is older than the refresh interval
 * (ADR 0023). Groups are never copied into the better-auth session; the request handle reads the
 * snapshot for every request (`event.locals.user.groups`), and only the permission policy may look
 * at it.
 *
 * A refresh runs under a session-level advisory lock per account, on a reserved connection, and
 * compares `user_group_sync.refreshed_at` with the value seen before the lock: concurrent requests
 * and instances refresh once, and a rotating refresh token is never used twice. No provider call
 * runs inside a transaction.
 */
import { and, eq, notInArray } from "drizzle-orm";
import {
	decryptOAuthToken,
	refreshAccessToken,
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
import { loggedUserEvents, type UserEvents, type UserField } from "./events.ts";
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
	/** The token request (better-auth's `refreshAccessToken`), injectable for tests. */
	refresh?: typeof refreshAccessToken;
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
			accessTokenExpiresAt: Date | undefined;
			refreshTokenExpiresAt: Date | undefined;
	  }
	| { kind: "rejected"; reason: string }
	| { kind: "failed"; reason: string };

export function createGroups({
	db,
	config,
	client,
	provider,
	cipher,
	events = loggedUserEvents(),
	clock = () => Temporal.Now.instant(),
	log = logger,
	refresh = refreshAccessToken,
	refreshTimeoutMs = REFRESH_TIMEOUT_MS,
}: GroupsOptions) {
	const interval = Temporal.Duration.from({
		seconds: config.refreshIntervalSeconds,
	});
	const maxAge = Temporal.Duration.from({ seconds: config.maxAgeSeconds });

	/** Whether `refreshedAt` lies more than `age` before `now`. */
	const olderThan = (
		refreshedAt: Temporal.Instant | null,
		age: Temporal.Duration,
		now: Temporal.Instant,
	) =>
		refreshedAt === null ||
		Temporal.Instant.compare(refreshedAt.add(age), now) <= 0;

	/** The user's snapshot and when it was last synced (null: never). */
	async function read(userId: string) {
		const found = await db.query.user.findFirst({
			where: { id: userId },
			columns: { id: true },
			with: { groups: { columns: { name: true } }, groupSync: true },
		});
		return {
			groups: new Set(found?.groups.map(({ name }) => name)) as GroupSet,
			refreshedAt: found?.groupSync?.refreshedAt ?? null,
		};
	}

	/** The user's account at the provider (tokens encrypted). */
	function accountOf(userId: string) {
		return db.query.account.findFirst({
			where: { userId, providerId: GROUPS_PROVIDER_ID },
		});
	}

	/**
	 * Writes a snapshot in `tx`: the sync record (a compare-and-set against `expected` when given:
	 * `null` means no record was seen), the group rows and the user's memberships. Emits `user.created`
	 * with the first snapshot of a user and `group.changed` when the set changed. Returns false when
	 * the compare-and-set lost (someone else wrote a newer snapshot); nothing is written then.
	 */
	async function writeSnapshot(
		tx: Transaction,
		userId: string,
		groups: readonly string[],
		now: Temporal.Instant,
		expected?: Temporal.Instant | null,
	): Promise<boolean> {
		const inserted =
			expected === undefined || expected === null
				? await tx
						.insert(userGroupSync)
						.values({ userId, refreshedAt: now })
						.onConflictDoNothing()
						.returning({ userId: userGroupSync.userId })
				: [];
		if (inserted.length === 0) {
			if (expected === null) return false;
			const updated = await tx
				.update(userGroupSync)
				.set({ refreshedAt: now })
				.where(
					and(
						eq(userGroupSync.userId, userId),
						expected === undefined
							? undefined
							: eq(userGroupSync.refreshedAt, expected),
					),
				)
				.returning({ userId: userGroupSync.userId });
			if (updated.length === 0) return false;
		}
		const created = inserted.length > 0;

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
			await events.groupChanged(tx, { userId, groups: next, added, removed });
		}
		return true;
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
	 * the groups claim, so that a missing one can be explained to the user. When the claims cannot
	 * be read now, nothing is written and the next request refreshes.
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
		const profileClaims = tokens.idToken
			? await provider
					.verify(tokens.idToken, "id_token", found.accountId)
					.catch(() => undefined)
			: undefined;
		const claim = groupsOf(claims, userId);
		const now = clock();
		await db.transaction(async (tx) => {
			const first = !(await tx.query.userGroupSync.findFirst({
				where: { userId },
			}));
			const changed = profileClaims
				? await updateProfile(tx, userId, profileFromClaims(profileClaims), now)
				: [];
			if (changed.length > 0 && !first) {
				await events.userUpdated(tx, { userId, changed });
			}
			await writeSnapshot(
				tx,
				userId,
				claim.kind === "groups" ? claim.groups : [],
				now,
			);
		});
		return claim;
	}

	/** Ends every session of the user (they share the account's refresh token). */
	async function endSessions(userId: string) {
		await db.delete(session).where(eq(session.userId, userId));
	}

	/** The token request with a timeout; classifies the answer. */
	async function redeem(refreshToken: string): Promise<Refreshed> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new Error("the token request timed out")),
				refreshTimeoutMs,
			);
		});
		try {
			const tokens = await Promise.race([
				(async () =>
					refresh({
						refreshToken,
						options: {
							clientId: client.clientId,
							clientSecret: client.clientSecret,
						},
						tokenEndpoint: await provider.tokenEndpoint(),
					}))(),
				timeout,
			]);
			return {
				kind: "tokens",
				accessToken: tokens.accessToken!,
				refreshToken: tokens.refreshToken,
				idToken: tokens.idToken,
				accessTokenExpiresAt: tokens.accessTokenExpiresAt,
				refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
			};
		} catch (error) {
			const answer = error as { error?: unknown; status?: unknown };
			if (answer?.error === "invalid_grant") {
				return { kind: "rejected", reason: "invalid_grant" };
			}
			return {
				kind: "failed",
				reason:
					error instanceof Error
						? error.message
						: `the provider answered ${String(answer?.status ?? "with an error")}: ${String(answer?.error)}`,
			};
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Refreshes the snapshot seen as `seen` (its `refreshed_at`), under the account's lock. Ends the
	 * sessions when the provider rejects the refresh, or when it fails and the snapshot has passed
	 * the hard maximum.
	 */
	async function refreshSnapshot(
		userId: string,
		seen: Temporal.Instant | null,
	): Promise<CurrentGroups> {
		const known = await accountOf(userId);
		if (!known) {
			log.warn({ userId }, "No account at the provider: ending the sessions");
			await endSessions(userId);
			return { kind: "ended", reason: "rejected" };
		}
		const reserved = await db.$client.reserve();
		try {
			// raw-sql: a session-level advisory lock per account, held during the provider call (no
			// transaction is open meanwhile).
			await reserved`SELECT pg_advisory_lock(hashtextextended(${`tingbok:groups:${known.id}`}, 0))`;
			try {
				return await refreshLocked(userId, seen);
			} finally {
				// raw-sql: releases the lock taken above.
				await reserved`SELECT pg_advisory_unlock(hashtextextended(${`tingbok:groups:${known.id}`}, 0))`;
			}
		} finally {
			reserved.release();
		}
	}

	async function refreshLocked(
		userId: string,
		seen: Temporal.Instant | null,
	): Promise<CurrentGroups> {
		const current = await read(userId);
		if (!sameInstant(current.refreshedAt, seen)) {
			// Another request or instance refreshed while this one waited for the lock.
			return { kind: "groups", groups: current.groups };
		}
		// Read after the lock: the previous holder may have stored a rotated refresh token.
		const found = (await accountOf(userId))!;
		const now = clock();
		const result: Refreshed = found.refreshToken
			? await redeem(await cipher.decrypt(found.refreshToken))
			: { kind: "rejected", reason: "no refresh token is stored" };

		if (result.kind === "rejected") {
			log.info(
				{ userId, reason: result.reason },
				"The provider rejected the refresh: ending the user's sessions",
			);
			await endSessions(userId);
			return { kind: "ended", reason: "rejected" };
		}

		let claims: Claims | undefined;
		let failure = result.kind === "failed" ? result.reason : undefined;
		if (result.kind === "tokens") {
			try {
				claims = await claimsOf(
					{
						accessToken: result.accessToken,
						idToken: result.idToken,
					},
					found.accountId,
				);
			} catch (error) {
				failure = (error as ProviderUnavailableError).message;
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
						accessTokenExpiresAt: result.accessTokenExpiresAt ?? null,
						...(result.refreshTokenExpiresAt
							? { refreshTokenExpiresAt: result.refreshTokenExpiresAt }
							: {}),
						updatedAt: dateFromInstant(now),
					})
					.where(eq(account.id, found.id));
				if (failure === undefined) {
					const claim = groupsOf(claims, userId);
					await writeSnapshot(
						tx,
						userId,
						claim.kind === "groups" ? claim.groups : [],
						now,
						current.refreshedAt,
					);
				}
			});
		}

		if (failure !== undefined) {
			if (olderThan(current.refreshedAt, maxAge, now)) {
				log.warn(
					{ userId, reason: failure },
					"The groups could not be refreshed and have passed GROUPS_MAX_AGE_SECONDS: ending the user's sessions",
				);
				await endSessions(userId);
				return { kind: "ended", reason: "expired" };
			}
			log.warn(
				{ userId, reason: failure },
				"The groups could not be refreshed: keeping the last ones until GROUPS_MAX_AGE_SECONDS",
			);
			return { kind: "groups", groups: current.groups };
		}
		return { kind: "groups", groups: (await read(userId)).groups };
	}

	/**
	 * The user's current groups for a request: the snapshot, refreshed first when it is older than
	 * the refresh interval.
	 */
	async function current(userId: string): Promise<CurrentGroups> {
		const snapshot = await read(userId);
		if (!olderThan(snapshot.refreshedAt, interval, clock())) {
			return { kind: "groups", groups: snapshot.groups };
		}
		return refreshSnapshot(userId, snapshot.refreshedAt);
	}

	return {
		current,
		syncAtSignIn,
		/** The snapshot as stored, without refreshing (tests, diagnostics). */
		read,
	};
}

function sameInstant(a: Temporal.Instant | null, b: Temporal.Instant | null) {
	return a === null || b === null ? a === b : a.equals(b);
}
