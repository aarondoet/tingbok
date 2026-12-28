/*
 * The calendar services an account can be at: CalDAV, which the plugin brings itself, and those of other plugins
 * (`registerProvider`). An account stores the key of its provider only, so its plugin may be off for a while.
 */
import { ActionAbort, type PluginDb } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { m } from "./i18n.gen.js";
import { account } from "./schema.ts";
import type {
	CalendarAccount,
	CalendarAccountData,
	CalendarAccountField,
	CalendarProvider,
} from "./types.ts";

/** The key of the plugin's own provider. */
export const CALDAV = "builtin:calendar/caldav";

/** What opening an account needs from the plugin. */
export interface ProviderEnv {
	/** The provider with this key, while its plugin is on. */
	providerOf(key: string): CalendarProvider | undefined;
	seal(plaintext: string, scope: string): string;
	open(sealed: string, scope: string): string;
	/** Runs a call of a provider at system level (`ctx.asSystem`). */
	asSystem<T>(run: () => Promise<T>): Promise<T>;
}

type AccountRow = typeof account.$inferSelect;

/** An error for an account whose plugin is switched off or gone: a job tries again later. */
export class ProviderOff extends Error {
	override name = "ProviderOff";

	constructor(key: string) {
		super(`The calendar service ${key} is switched off`);
	}
}

/** The scope of the secrets of an account in `ctx.secrets`. */
export const secretsScope = (accountId: string) => `account:${accountId}`;

const mapValues = (
	record: Readonly<Record<string, string>>,
	change: (value: string) => string,
) =>
	Object.fromEntries(
		Object.entries(record).map(([key, value]) => [key, change(value)]),
	);

export const sealSecrets = (
	env: Pick<ProviderEnv, "seal">,
	accountId: string,
	secrets: Readonly<Record<string, string>>,
) => mapValues(secrets, (text) => env.seal(text, secretsScope(accountId)));

export const openSecrets = (
	env: Pick<ProviderEnv, "open">,
	{ id, secrets }: Pick<AccountRow, "id" | "secrets">,
) => mapValues(secrets, (sealed) => env.open(sealed, secretsScope(id)));

/** An account that is not stored yet, or is about to be stored: what it renews is kept in `secrets` only. */
export function draftAccount(
	data: CalendarAccountData,
): CalendarAccount & { secrets: Record<string, string> } {
	const draft = {
		values: { ...data.values },
		secrets: { ...data.secrets },
		async renew(fetch: Parameters<CalendarAccount["renew"]>[0]) {
			draft.secrets = {
				...draft.secrets,
				...(await fetch({ ...draft.secrets })),
			};
			return draft.secrets;
		},
	};
	return draft;
}

/**
 * A stored account for the calls of its provider. Renewed secrets are stored under the lock of the row, so of several
 * instances that find a token run out one fetches a new one, and the others take it from the row.
 */
export function openAccount(
	db: PluginDb,
	env: ProviderEnv,
	row: AccountRow,
): CalendarAccount {
	let sealed = row.secrets;
	return {
		values: row.values,
		secrets: openSecrets(env, row),
		renew: (fetch) =>
			db.transaction(async (tx) => {
				const [current] = await tx
					.select()
					.from(account)
					.where(eq(account.id, row.id))
					.for("update");
				if (current === undefined) {
					throw new Error("The calendar account was removed");
				}
				const stored = openSecrets(env, current);
				// Sealing the same text twice differs, so equal texts mean that nobody has stored new ones since.
				if (!isDeepStrictEqual(current.secrets, sealed)) {
					sealed = current.secrets;
					return stored;
				}
				const secrets = { ...stored, ...(await fetch(stored)) };
				sealed = sealSecrets(env, row.id, secrets);
				await tx
					.update(account)
					.set({ secrets: sealed })
					.where(eq(account.id, row.id));
				return secrets;
			}),
	};
}

/** The provider of a stored account with the account opened, or an error while its plugin is off. */
export function connect(
	db: PluginDb,
	env: ProviderEnv,
	row: AccountRow,
): {
	/** Runs a call of the provider. */
	call<T>(
		run: (provider: CalendarProvider, account: CalendarAccount) => Promise<T>,
	): Promise<T>;
} {
	const provider = env.providerOf(row.provider);
	if (provider === undefined) throw new ProviderOff(row.provider);
	const opened = openAccount(db, env, row);
	return { call: (run) => env.asSystem(() => run(provider, opened)) };
}

/** The fields of a provider that hold secrets, or those that do not. */
export const fieldsOf = (
	{ fields = [] }: Pick<CalendarProvider, "fields">,
	secret: boolean,
): CalendarAccountField[] =>
	fields.filter((field) => (field.type === "secret") === secret);

/**
 * What an account holds after the form: the typed values, and the stored secret of each secret field that was left
 * empty. What a sign-in stored in addition stays. A required field without a value is refused.
 */
export function mergedAccount(
	provider: CalendarProvider,
	typed: Readonly<Record<string, string>>,
	stored?: CalendarAccountData,
): CalendarAccountData {
	const values = { ...stored?.values };
	const secrets = { ...stored?.secrets };
	for (const { id, type, required = true } of provider.fields ?? []) {
		const value = (typed[id] ?? "").trim();
		const target = type === "secret" ? secrets : values;
		if (value !== "") target[id] = type === "secret" ? typed[id]! : value;
		else if (type !== "secret") delete target[id];
		if (required && target[id] === undefined) {
			throw new ActionAbort(m.error_fields_required);
		}
	}
	return { values, secrets };
}

/** The calendars of an account, asked from its service; a failure without a reason of its own is "unreachable". */
export async function calendarsAt(
	env: Pick<ProviderEnv, "asSystem">,
	provider: CalendarProvider,
	opened: CalendarAccount,
): Promise<{ id: string; name: string }[]> {
	try {
		return await env.asSystem(() => provider.calendars(opened));
	} catch (error) {
		if (error instanceof ActionAbort) throw error;
		throw new ActionAbort(m.error_account_unreachable, { cause: error });
	}
}
