/*
 * CalDAV accounts and their calendars: saving an account (discovering its calendars and storing them, with
 * their flags kept), testing a connection without saving, the calendars' pull, push and default flags, and
 * the listing the screens and exports use. Passwords are sealed with the plugin's secret service and are
 * never returned.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import type { DiscoveredCalendar } from "./dav.ts";
import { account, calendar } from "./schema.ts";
import { newId } from "./source.ts";
import type { CalendarRef } from "./types.ts";

/** What the accounts need from the plugin: the clock, the secrets and the discovery of a server. */
export interface AccountEnv {
	now(): string;
	seal(plaintext: string, scope: string): string;
	open(sealed: string, scope: string): string;
	/** Lists the calendars of a server for a user and password. */
	discover(connection: {
		serverUrl: string;
		username: string;
		password: string;
	}): Promise<DiscoveredCalendar[]>;
}

/** The fields of an account as a user or an administrator types them. */
export interface AccountInput {
	label: string;
	serverUrl: string;
	username: string;
	/** A new password. Absent or empty on an update keeps the stored one. */
	password?: string;
}

/** An account as the screens see it: no password. */
export interface AccountView {
	id: string;
	scope: "user" | "shared";
	label: string;
	serverUrl: string;
	username: string;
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

/** The account id a sealed password belongs to (its scope in `ctx.secrets`). */
export function passwordScope(accountId: string): string {
	return `account:${accountId}`;
}

/** The discovered calendars of an account, with the flags they keep (new ones start with every flag off). */
function calendarRow(
	ownerId: string | null,
	accountId: string,
	found: DiscoveredCalendar,
	stamp: string,
	existing: typeof calendar.$inferSelect | undefined,
) {
	return {
		id: existing?.id ?? newId(),
		accountId,
		ownerId,
		href: found.href,
		displayName: found.displayName,
		ctag: found.ctag ?? null,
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

/** The account with its calendars, or undefined. */
export async function accountView(
	db: PluginDb,
	id: string,
): Promise<AccountView | undefined> {
	const [row] = await db.select().from(account).where(eq(account.id, id));
	if (row === undefined) return undefined;
	return {
		id: row.id,
		scope: row.scope as "user" | "shared",
		label: row.label,
		serverUrl: row.serverUrl,
		username: row.username,
		calendars: await calendarsOf(db, row.id),
	};
}

/** The accounts of a scope (and, for a user's, of that user), with their calendars. */
export async function listAccounts(
	db: PluginDb,
	scope: "user" | "shared",
	ownerId?: string,
): Promise<AccountView[]> {
	const rows = await db
		.select()
		.from(account)
		.where(
			scope === "user"
				? and(eq(account.scope, "user"), eq(account.ownerId, ownerId ?? ""))
				: eq(account.scope, "shared"),
		);
	const views: AccountView[] = [];
	for (const row of rows) {
		views.push({
			id: row.id,
			scope,
			label: row.label,
			serverUrl: row.serverUrl,
			username: row.username,
			calendars: await calendarsOf(db, row.id),
		});
	}
	return views.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Saves an account. A new one (or one whose server or user changed) is checked by discovering its calendars
 * first, and nothing is stored when that fails; the discovered calendars replace the stored ones, keeping the
 * flags of those that still exist.
 */
export async function saveAccount(
	db: PluginDb,
	env: AccountEnv,
	scope: "user" | "shared",
	ownerId: string | undefined,
	id: string | undefined,
	input: AccountInput,
): Promise<AccountView> {
	const stamp = env.now();
	const [existing] =
		id === undefined
			? [undefined]
			: await db
					.select()
					.from(account)
					.where(
						scope === "user"
							? and(
									eq(account.id, id),
									eq(account.scope, "user"),
									eq(account.ownerId, ownerId ?? ""),
								)
							: and(eq(account.id, id), eq(account.scope, "shared")),
					);
	if (id !== undefined && existing === undefined)
		throw new Error("account-not-found");
	const accountId = existing?.id ?? newId();
	const password =
		input.password !== undefined && input.password !== ""
			? input.password
			: existing === undefined
				? undefined
				: env.open(existing.sealedPassword, passwordScope(existing.id));
	if (password === undefined) throw new Error("password-required");
	const discovered = await env.discover({
		serverUrl: input.serverUrl,
		username: input.username,
		password,
	});
	const sealed = env.seal(password, passwordScope(accountId));
	const values = {
		label: input.label,
		serverUrl: input.serverUrl,
		username: input.username,
		sealedPassword: sealed,
		updatedAt: stamp,
	};
	await db.transaction(async (tx) => {
		if (existing === undefined) {
			await tx.insert(account).values({
				id: accountId,
				scope,
				ownerId: scope === "user" ? (ownerId ?? null) : null,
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
		const hrefs = new Set(discovered.map((found) => found.href));
		const gone = stored
			.filter((row) => !hrefs.has(row.href))
			.map((row) => row.id);
		if (gone.length > 0) {
			await tx.delete(calendar).where(inArray(calendar.id, gone));
		}
		for (const found of discovered) {
			const current = stored.find((row) => row.href === found.href);
			const row = calendarRow(
				scope === "user" ? (ownerId ?? null) : null,
				accountId,
				found,
				stamp,
				current,
			);
			if (current === undefined) {
				await tx.insert(calendar).values(row);
			} else {
				await tx
					.update(calendar)
					.set({
						displayName: row.displayName,
						ctag: row.ctag,
						updatedAt: stamp,
					})
					.where(eq(calendar.id, current.id));
			}
		}
	});
	return (await accountView(db, accountId))!;
}

/** Deletes an account, its calendars and their pending pushes (the events stay on the server). */
export async function deleteAccount(
	db: PluginDb,
	scope: "user" | "shared",
	ownerId: string | undefined,
	id: string,
): Promise<void> {
	const deleted = await db
		.delete(account)
		.where(
			scope === "user"
				? and(
						eq(account.id, id),
						eq(account.scope, "user"),
						eq(account.ownerId, ownerId ?? ""),
					)
				: and(eq(account.id, id), eq(account.scope, "shared")),
		)
		.returning({ id: account.id });
	if (deleted.length === 0) throw new Error("account-not-found");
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
	if (row === undefined || !allowed) throw new Error("calendar-not-found");
	const push = flags.push ?? row.push;
	const isDefault = flags.isDefault ?? row.isDefault;
	if (isDefault && (!push || row.ownerId === null)) {
		throw new Error("default-needs-push");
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
	const scopeOf = new Map<string, "user" | "shared">();
	const own = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.scope, "user"), eq(account.ownerId, userId)));
	for (const row of own) scopeOf.set(row.id, "user");
	const shared = await db
		.select({ id: account.id })
		.from(account)
		.where(eq(account.scope, "shared"));
	for (const row of shared) scopeOf.set(row.id, "shared");
	if (scopeOf.size === 0) return [];
	const rows = await db
		.select()
		.from(calendar)
		.where(inArray(calendar.accountId, [...scopeOf.keys()]));
	return rows
		.filter((row) => options.writable !== true || row.push)
		.map((row) => ({
			id: row.id,
			accountId: row.accountId,
			displayName: row.displayName,
			scope: scopeOf.get(row.accountId) ?? "user",
			pull: row.pull,
			push: row.push,
			isDefault: row.isDefault,
		}));
}
