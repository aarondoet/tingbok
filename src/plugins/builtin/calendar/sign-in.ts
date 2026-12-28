/*
 * The sign-in at the page of a calendar service (`CalendarSignIn`). The person leaves the app with a random `state`
 * and comes back with it. Only its hash is stored, with who left and what the account will hold, so the way back works
 * once, for an hour, for the same person and on any instance.
 */
import { createHash, randomBytes } from "node:crypto";
import { ActionAbort, type PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, lt } from "drizzle-orm";
import {
	type AccountEnv,
	type AccountInput,
	type AccountOwner,
	availableProvider,
	storeAccount,
	typedAccount,
} from "./accounts.ts";
import { m } from "./i18n.gen.js";
import { signIn } from "./schema.ts";
import type { CalendarAccountData } from "./types.ts";

/** How long somebody may take at the page of the service. */
const SIGN_IN_TIME = Temporal.Duration.from({ hours: 1 });

/** What became of a sign-in, as the settings page says it. */
export type SignInResult = "connected" | "expired" | "failed";

/** Where every service sends people back to. */
export const signInUrl = (baseUrl: string) =>
	`${baseUrl}/api/v1/plugins/builtin/calendar/sign-in`;

const hashOfState = (state: string) =>
	createHash("sha256").update(state).digest("hex");
const scopeOf = (stateHash: string) => `sign-in:${stateHash}`;

/** What is kept until the return. */
type Kept = { data: CalendarAccountData; keep: Record<string, string> };

/** Starts a sign-in with what the form says, and answers the address of the service's page. */
export async function startSignIn(
	db: PluginDb,
	env: AccountEnv,
	{
		userId,
		owner,
		baseUrl,
		id,
		label,
		...input
	}: AccountInput & {
		userId: string;
		owner: AccountOwner;
		baseUrl: string;
		id?: string | undefined;
	},
): Promise<string> {
	const { provider, key, data } = await typedAccount(db, env, owner, id, input);
	const page = provider.signIn;
	if (page === undefined) throw new ActionAbort(m.error_no_sign_in);
	const state = randomBytes(32).toString("base64url");
	const { url, keep = {} } = await env.asSystem(() =>
		page.start({ state, redirectUrl: signInUrl(baseUrl), account: data }),
	);
	// The browser goes there, so it must be a page and not, for example, a script.
	if (new URL(url).protocol !== "https:") {
		throw new RangeError("The sign-in page of a calendar service is https");
	}
	const now = Temporal.Instant.from(env.now());
	const stateHash = hashOfState(state);
	await db.delete(signIn).where(lt(signIn.expiresAt, now.toString()));
	await db.insert(signIn).values({
		stateHash,
		userId,
		scope: owner.scope,
		provider: key,
		accountId: id ?? null,
		label,
		sealed: env.seal(
			JSON.stringify({ data, keep } satisfies Kept),
			scopeOf(stateHash),
		),
		expiresAt: now.add(SIGN_IN_TIME).toString(),
	});
	return url;
}

/**
 * Takes somebody back from the page of a service and stores the account. `mayManage` says whether they may (still)
 * change the accounts of the instance. The answer names what they came back from, for the page to show.
 */
export async function finishSignIn(
	db: PluginDb,
	env: AccountEnv & {
		mayManage(): Promise<boolean>;
		/** Notes why a sign-in failed, for the administrators. */
		failed(error: unknown, provider: string): void;
	},
	{
		userId,
		baseUrl,
		query,
	}: { userId: string; baseUrl: string; query: Record<string, string> },
): Promise<{ scope: "user" | "shared"; result: SignInResult }> {
	const stateHash = hashOfState(query["state"] ?? "");
	const [row] = await db
		.delete(signIn)
		.where(eq(signIn.stateHash, stateHash))
		.returning();
	// Somebody else's link is like none: it would connect their account to this person.
	if (row === undefined || row.userId !== userId) {
		return { scope: "user", result: "expired" };
	}
	const scope = row.scope as "user" | "shared";
	if (row.expiresAt < env.now()) return { scope, result: "expired" };
	if (scope === "shared" && !(await env.mayManage())) {
		return { scope: "user", result: "failed" };
	}
	const { data, keep } = JSON.parse(
		env.open(row.sealed, scopeOf(stateHash)),
	) as Kept;
	try {
		const provider = availableProvider(env, row.provider);
		const answer = await env.asSystem(() =>
			provider.signIn!.finish({
				query,
				redirectUrl: signInUrl(baseUrl),
				keep,
				account: data,
			}),
		);
		// The account is stored as a whole or not at all, and the used sign-in stays used.
		await db.transaction((tx) =>
			storeAccount(
				tx,
				env,
				scope === "user" ? { scope, ownerId: userId } : { scope },
				row.accountId ?? undefined,
				{
					label: row.label,
					provider,
					key: row.provider,
					data: {
						values: { ...data.values, ...answer.values },
						secrets: { ...data.secrets, ...answer.secrets },
					},
				},
			),
		);
		return { scope, result: "connected" };
	} catch (error) {
		env.failed(error, row.provider);
		return { scope, result: "failed" };
	}
}
