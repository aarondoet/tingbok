/*
 * Calendar accounts and their calendars: saving an account (reading its calendars from the service and storing them,
 * with their flags kept), the calendars' pull, push and default flags, and the listing the screens and exports use.
 * Secrets are sealed with the plugin's secret service and are never returned.
 */
import { and, eq, inArray, or } from "drizzle-orm";
import { ActionAbort, type PluginDb } from "@tingbok/plugin-sdk";
import { isDeepStrictEqual } from "node:util";
import {
	calendarsAt,
	draftAccount,
	fieldsOf,
	mergedAccount,
	openAccount,
	openSecrets,
	type ProviderEnv,
	sealSecrets,
} from "./providers.ts";
import { account, calendar } from "./schema.ts";
import { m } from "./i18n.gen.js";
import { newId } from "./source.ts";
import type {
	CalendarAccount,
	CalendarAccountData,
	CalendarProvider,
	CalendarRef,
} from "./types.ts";

/** What the accounts need from the plugin: the clock, the secrets and the services. */
export interface AccountEnv extends ProviderEnv {
	now(): string;
}

/** An account as a user or an administrator types it. */
export interface AccountInput {
	/** The key of the service; for a stored account the one it has. */
	provider: string;
	label: string;
	/** The fields of the service. An empty secret keeps the stored one. */
	fields: Record<string, string>;
}

/** A calendar service as the form of an account shows it, with its texts in the reader's language. */
export interface ServiceView {
	/** The key of its provider. */
	key: string;
	label: string;
	/** Whether a new account is connected at a page of the service. */
	signIn: boolean;
	fields: {
		id: string;
		label: string;
		hint?: string | undefined;
		type: "text" | "url" | "secret";
		required: boolean;
	}[];
}

/** An account as the screens see it: no secrets. */
export interface AccountView {
	id: string;
	scope: "user" | "shared";
	provider: string;
	/** Whether its service is there; its plugin may be switched off. */
	available: boolean;
	label: string;
	/** The fields that are no secrets, in the order of the form. */
	values: { id: string; value: string }[];
	calendars: CalendarView[];
}

/** A calendar as the screens see it. */
export interface CalendarView {
	id: string;
	displayName: string;
	href: string;
	pull: boolean;
	push: boolean;
	isDefault: boolean;
}

/** Whose accounts an operation works on: one user's own accounts, or the instance's shared accounts. */
export type AccountOwner =
	{ scope: "user"; ownerId: string } | { scope: "shared" };

/** The rows of the accounts an owner has. */
function ownedBy(owner: AccountOwner) {
	return owner.scope === "user"
		? and(eq(account.scope, "user"), eq(account.ownerId, owner.ownerId))
		: eq(account.scope, "shared");
}

/** A calendar the service reported, with the flags it keeps (a new one starts with every flag off). */
function calendarRow(
	ownerId: string | null,
	accountId: string,
	found: { id: string; name: string },
	stamp: string,
	existing: typeof calendar.$inferSelect | undefined,
) {
	return {
		id: existing?.id ?? newId(),
		accountId,
		ownerId,
		href: found.id,
		displayName: found.name,
		pull: existing?.pull ?? false,
		push: existing?.push ?? false,
		isDefault: existing?.isDefault ?? false,
		createdAt: existing?.createdAt ?? stamp,
		updatedAt: stamp,
	};
}

/** The account's calendars, as the screens list them. */
async function calendarsOf(
	db: PluginDb,
	accountId: string,
): Promise<CalendarView[]> {
	const rows = await db
		.select()
		.from(calendar)
		.where(eq(calendar.accountId, accountId));
	return rows
		.map((row) => ({
			id: row.id,
			displayName: row.displayName,
			href: row.href,
			pull: row.pull,
			push: row.push,
			isDefault: row.isDefault,
		}))
		.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** The account with its calendars, as the screens show it. */
async function viewOf(
	db: PluginDb,
	env: Pick<ProviderEnv, "providerOf">,
	row: typeof account.$inferSelect,
): Promise<AccountView> {
	const provider = env.providerOf(row.provider);
	// A service that is off cannot name its fields: their stored order says nothing, so they go by name.
	const ids =
		provider === undefined
			? Object.keys(row.values).sort()
			: fieldsOf(provider, false).map((field) => field.id);
	return {
		id: row.id,
		scope: row.scope as "user" | "shared",
		provider: row.provider,
		available: provider !== undefined,
		label: row.label,
		values: ids
			.filter((id) => row.values[id] !== undefined)
			.map((id) => ({ id, value: row.values[id]! })),
		calendars: await calendarsOf(db, row.id),
	};
}

/** The accounts of an owner, with their calendars. */
export async function listAccounts(
	db: PluginDb,
	env: Pick<ProviderEnv, "providerOf">,
	owner: AccountOwner,
): Promise<AccountView[]> {
	const rows = await db.select().from(account).where(ownedBy(owner));
	const views: AccountView[] = [];
	for (const row of rows) views.push(await viewOf(db, env, row));
	return views.sort((a, b) => a.label.localeCompare(b.label));
}

/** An account of an owner, locked for a change; another one, or none, is "not found". */
export async function ownedAccount(
	db: PluginDb,
	owner: AccountOwner,
	id: string,
): Promise<typeof account.$inferSelect> {
	const [row] = await db
		.select()
		.from(account)
		.where(and(eq(account.id, id), ownedBy(owner)))
		.for("update");
	if (row === undefined) throw new ActionAbort(m.error_account_not_found);
	return row;
}

/** The provider with this key, or a refusal while its plugin is off. */
export function availableProvider(
	env: Pick<ProviderEnv, "providerOf">,
	key: string,
): CalendarProvider {
	const provider = env.providerOf(key);
	if (provider === undefined) throw new ActionAbort(m.error_service_off);
	return provider;
}

/**
 * What a form says about an account: its provider, and the account as it would be stored. A stored account keeps its
 * service. Its row stays locked until the transaction ends, so secrets that a job renews meanwhile are not overwritten
 * with those read here.
 */
export async function typedAccount(
	db: PluginDb,
	env: ProviderEnv,
	owner: AccountOwner,
	id: string | undefined,
	input: Omit<AccountInput, "label">,
): Promise<{
	provider: CalendarProvider;
	key: string;
	data: CalendarAccountData;
	/** The account for a call that does not save it. */
	opened: CalendarAccount;
}> {
	if (id === undefined) {
		const provider = availableProvider(env, input.provider);
		const data = mergedAccount(provider, input.fields);
		return { provider, key: input.provider, data, opened: draftAccount(data) };
	}
	const existing = await ownedAccount(db, owner, id);
	const { provider: key, values } = existing;
	const provider = availableProvider(env, key);
	const stored = { values, secrets: openSecrets(env, existing) };
	const data = mergedAccount(provider, input.fields, stored);
	return {
		provider,
		key,
		data,
		// Secrets that a call renews replace the stored ones only when they are of the account as it is stored.
		opened: isDeepStrictEqual(data, stored)
			? openAccount(db, env, existing)
			: draftAccount(data),
	};
}

/** Saves what a form says. An account at a service with a sign-in page is new only after the sign-in. */
export async function saveAccount(
	db: PluginDb,
	env: AccountEnv,
	owner: AccountOwner,
	id: string | undefined,
	{ label, ...input }: AccountInput,
): Promise<AccountView> {
	const typed = await typedAccount(db, env, owner, id, input);
	if (id === undefined && typed.provider.signIn !== undefined) {
		throw new ActionAbort(m.error_sign_in_needed);
	}
	return storeAccount(db, env, owner, id, { label, ...typed });
}

/**
 * Stores an account. It is checked first by asking the service for its calendars, and nothing is stored when that
 * fails; the answer replaces the stored calendars, keeping the flags of those that still exist.
 */
export async function storeAccount(
	db: PluginDb,
	env: AccountEnv,
	owner: AccountOwner,
	id: string | undefined,
	{
		label,
		provider,
		key,
		data,
	}: {
		label: string;
		provider: CalendarProvider;
		key: string;
		data: CalendarAccountData;
	},
): Promise<AccountView> {
	const stamp = env.now();
	const accountId = id ?? newId();
	// The owner of a user's account is that user; a shared account has none.
	const calendarOwner = owner.scope === "user" ? owner.ownerId : null;
	const draft = draftAccount(data);
	const discovered = await calendarsAt(env, provider, draft);
	const values = {
		label,
		values: draft.values,
		secrets: sealSecrets(env, accountId, draft.secrets),
		updatedAt: stamp,
	};
	await db.transaction(async (tx) => {
		if (id === undefined) {
			await tx.insert(account).values({
				id: accountId,
				provider: key,
				scope: owner.scope,
				ownerId: calendarOwner,
				...values,
				createdAt: stamp,
			});
		} else {
			await tx.update(account).set(values).where(eq(account.id, accountId));
		}
		const stored = await tx
			.select()
			.from(calendar)
			.where(eq(calendar.accountId, accountId));
		const hrefs = new Set(discovered.map((found) => found.id));
		const gone = stored
			.filter((row) => !hrefs.has(row.href))
			.map((row) => row.id);
		if (gone.length > 0) {
			await tx.delete(calendar).where(inArray(calendar.id, gone));
		}
		for (const found of discovered) {
			const current = stored.find((row) => row.href === found.id);
			const row = calendarRow(calendarOwner, accountId, found, stamp, current);
			if (current === undefined) {
				await tx.insert(calendar).values(row);
			} else {
				await tx
					.update(calendar)
					.set({
						displayName: row.displayName,
						updatedAt: stamp,
					})
					.where(eq(calendar.id, current.id));
			}
		}
	});
	return viewOf(db, env, await ownedAccount(db, owner, accountId));
}

/** Deletes an account, its calendars and their pending pushes (the events stay on the server). */
export async function deleteAccount(
	db: PluginDb,
	owner: AccountOwner,
	id: string,
): Promise<void> {
	const deleted = await db
		.delete(account)
		.where(and(eq(account.id, id), ownedBy(owner)))
		.returning({ id: account.id });
	if (deleted.length === 0) throw new ActionAbort(m.error_account_not_found);
}

/** Sets a calendar's flags. A default calendar is writable, and a user has at most one. */
export async function setCalendarFlags(
	db: PluginDb,
	env: Pick<AccountEnv, "now">,
	calendarId: string,
	access: { ownerId?: string; shared: boolean },
	flags: { pull?: boolean; push?: boolean; isDefault?: boolean },
): Promise<CalendarView> {
	const [row] = await db
		.select()
		.from(calendar)
		.where(eq(calendar.id, calendarId));
	const allowed =
		row !== undefined &&
		(access.shared
			? row.ownerId === null
			: row.ownerId !== null && row.ownerId === access.ownerId);
	if (row === undefined || !allowed)
		throw new ActionAbort(m.error_calendar_not_found);
	const push = flags.push ?? row.push;
	const isDefault = flags.isDefault ?? row.isDefault;
	if (isDefault && (!push || row.ownerId === null)) {
		throw new ActionAbort(m.error_default_needs_push);
	}
	const stamp = env.now();
	await db.transaction(async (tx) => {
		if (isDefault && row.ownerId !== null && !row.isDefault) {
			await tx
				.update(calendar)
				.set({ isDefault: false, updatedAt: stamp })
				.where(
					and(eq(calendar.ownerId, row.ownerId), eq(calendar.isDefault, true)),
				);
		}
		await tx
			.update(calendar)
			.set({
				pull: flags.pull ?? row.pull,
				push,
				isDefault,
				updatedAt: stamp,
			})
			.where(eq(calendar.id, calendarId));
	});
	return {
		id: row.id,
		displayName: row.displayName,
		href: row.href,
		pull: flags.pull ?? row.pull,
		push,
		isDefault,
	};
}

/** The calendars a user may write to (`writable`) or see: their own, then the shared ones. */
export async function calendarsFor(
	db: PluginDb,
	userId: string,
	options: { writable?: boolean } = {},
): Promise<CalendarRef[]> {
	const rows = await db
		.select({ row: calendar, scope: account.scope })
		.from(calendar)
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(
			or(
				and(eq(account.scope, "user"), eq(account.ownerId, userId)),
				eq(account.scope, "shared"),
			),
		);
	return rows
		.filter((item) => options.writable !== true || item.row.push)
		.map(({ row, scope }) => ({
			id: row.id,
			accountId: row.accountId,
			displayName: row.displayName,
			scope: scope as "user" | "shared",
			pull: row.pull,
			push: row.push,
			isDefault: row.isDefault,
		}));
}
