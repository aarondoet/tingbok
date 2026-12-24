/*
 * Core's datasets about an account, as the person export reads them (ADR 0075): found by the account's id,
 * disclosed without anyone else, and summarized in the person's language.
 */
import { createDatasetRunner } from "@tingbok/plugin-sdk/runtime/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import * as v from "valibot";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	auditLog,
	group,
	pluginSetting,
	session,
	user,
	userGroup,
	userGroupSync,
	userSetting,
} from "../db/schema/index.ts";
import { coreDatasets } from "./core-datasets.ts";

const database = await useTestDatabase();
const config = configFor(database);
const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const ADA = "00000000-0000-4000-8000-0000000000a1";
const MAX = "00000000-0000-4000-8000-0000000000b1";
const FIREFOX =
	"Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const UNTIL = dateFromInstant(Temporal.Instant.from("2027-01-01T00:00:00Z"));
const AT = Temporal.Instant.from("2026-12-01T08:00:00Z");

const entries = new Map(
	coreDatasets({
		manifests: () => [
			{
				id: "x:y" as never,
				settings: { user: v.object({ a: v.number() }) },
			},
		],
		timeZone: async () => "UTC",
		clock: () => AT,
		purgeProtocol: async () => false,
		purgeUser: async () => false,
	}).map((entry) => [entry.key, entry]),
);
const datasets = createDatasetRunner({
	registrations: {
		datasets: () => [...entries.values()],
		dataset: (key: string) => entries.get(key),
	},
	transact: (_source: "core", fn) => db().transaction((tx) => fn(tx as never)),
	reasons: { invalid: (() => "") as never, duplicate: (() => "") as never },
});

/** What the person export asks: the records of an owner, disclosed to them. */
async function disclosed(
	key: string,
	subject: { user?: string[]; person?: string[] },
	locale = "en",
) {
	const ids = new Set<string>();
	for (const kind of ["user", "person"] as const) {
		for (const id of subject[kind] ?? []) {
			const page = await datasets.list(key, {
				limit: 100,
				owner: { kind, id },
			});
			for (const ref of page.refs) ids.add(ref.id);
		}
	}
	return datasets.disclose(key, {
		ids: [...ids],
		subject,
		actor: { kind: "user", id: MAX },
		locale,
		timeZone: "UTC",
	});
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await db()
		.insert(user)
		.values([
			{
				id: ADA,
				name: "Ada",
				email: "ada@example.org",
				username: "ada",
				locale: "de",
			},
			{ id: MAX, name: "Max", email: "max@example.org", locale: "en" },
		]);
	await db()
		.insert(userSetting)
		.values({ userId: ADA, key: "protocol.layout", value: "split" });
	const groups = await db()
		.insert(group)
		.values([{ name: "staff" }, { name: "board" }])
		.returning({ groupId: group.id });
	await db()
		.insert(userGroup)
		.values(groups.map(({ groupId }) => ({ userId: ADA, groupId })));
	await db().insert(userGroupSync).values({ userId: ADA, refreshedAt: AT });
	await db()
		.insert(session)
		.values([
			{
				token: "SECRET-token",
				userId: ADA,
				expiresAt: UNTIL,
				ipAddress: "192.0.2.7",
				userAgent: FIREFOX,
			},
			{
				token: "SECRET-odd",
				userId: ADA,
				expiresAt: UNTIL,
				userAgent: "curl/8",
			},
			{
				token: "SECRET-max",
				userId: MAX,
				expiresAt: UNTIL,
			},
		]);
	await db()
		.insert(pluginSetting)
		.values([
			{ pluginId: "x:y", scope: "user", scopeId: ADA, value: { a: 1 } },
			{ pluginId: "x:gone", scope: "user", scopeId: ADA, value: { b: 1 } },
			{ pluginId: "x:y", scope: "user", scopeId: MAX, value: { a: 2 } },
			{ pluginId: "x:y", scope: "global", scopeId: "", value: { a: 3 } },
		]);
	await db()
		.insert(auditLog)
		.values([
			{
				at: AT,
				actorKind: "user",
				actorId: ADA,
				action: "core:auth.login",
				ip: "192.0.2.7",
				userAgent: FIREFOX,
			},
			{
				at: AT,
				actorKind: "user",
				actorId: MAX,
				action: "builtin:people:person.updated",
				targetKind: "builtin:people",
				targetId: "P-1",
				metadata: { fields: ["email"] },
				ip: "192.0.2.99",
			},
			{
				at: AT,
				actorKind: "user",
				actorId: MAX,
				action: "core:auth.login",
			},
		]);
});
afterAll(() => stopDatabase());

describe("core's datasets about an account", () => {
	it("finds the account with its profile and settings", async () => {
		const [account, ...more] = await disclosed("core/users", { user: [ADA] });
		expect(more).toEqual([]);
		expect(account).toMatchObject({
			id: ADA,
			owners: { user: [ADA] },
			data: {
				email: "ada@example.org",
				settings: { "protocol.layout": "split" },
			},
		});
		expect(account!.summary).toContain("### User account");
		expect(account!.summary).toContain("ada@example.org");
		expect(account!.summary).toContain("protocol.layout");
		const [plain] = await disclosed("core/users", { user: [MAX] });
		expect(plain!.summary).not.toContain("Settings");
	});

	it("finds the groups the identity provider sent", async () => {
		const [groups] = await disclosed("core/user-groups", { user: [ADA] });
		expect(groups).toMatchObject({
			data: { groups: ["board", "staff"], refreshedAt: AT.toString() },
		});
		expect(groups!.summary).toContain("board, staff");
		const [none] = await disclosed("core/user-groups", { user: [MAX] });
		expect(none!.data).toEqual({ groups: [], refreshedAt: null });
	});

	it("finds the sessions without their tokens", async () => {
		const sessions = await disclosed("core/sessions", { user: [ADA] });
		expect(sessions).toHaveLength(2);
		expect(JSON.stringify(sessions)).not.toContain("SECRET");
		const summaries = sessions.map((entry) => entry.summary).join("\n");
		expect(summaries).toContain("192.0.2.7");
		expect(summaries).toContain("Firefox");
		expect(summaries).toContain("curl/8");
	});

	it("finds the settings of the user, and nobody else's", async () => {
		const settings = await disclosed("core/plugin-settings", { user: [ADA] });
		settings.sort((a, b) => a.id.localeCompare(b.id));
		expect(settings.map((entry) => entry.id)).toEqual([
			`x:gone|user|${ADA}`,
			`x:y|user|${ADA}`,
		]);
		expect(settings[0]!.summary).toBe("### Settings of the plugin x:gone");
		expect(settings[1]!.summary).toContain('- **Settings:** {"a":1}');
	});

	it("finds the audit entries by the account and about the person, without who else acted", async () => {
		const audit = await disclosed("core/audit-log", {
			user: [ADA],
			person: ["P-1"],
		});
		// The database itself records each session as a sign-in.
		expect(audit).toHaveLength(4);
		const about = audit.find((entry) => entry.others > 0)!;
		expect(about.data).toMatchObject({
			action: "builtin:people:person.updated",
			actorId: null,
			targetId: "P-1",
			ip: null,
			metadata: { fields: ["email"] },
		});
		expect(about.summary).toContain("builtin:people P-1");
		expect(JSON.stringify(audit)).not.toContain(MAX);
		const own = audit.filter((entry) => entry !== about);
		for (const { data, summary } of own) {
			expect(data).toMatchObject({ actorId: ADA, metadata: null });
			expect(summary).toContain("core:auth.login");
		}
	});

	it("writes the summary in the language asked for", async () => {
		const [account] = await disclosed("core/users", { user: [ADA] }, "de");
		expect(account!.summary).toContain("### Benutzerkonto");
	});

	it("reads its records page by page", async () => {
		for (const key of ["core/user-groups", "core/sessions", "core/audit-log"]) {
			const all = (await datasets.list(key, { limit: 100 })).refs;
			const first = await datasets.list(key, { limit: 1 });
			const rest = await datasets.list(key, {
				limit: 100,
				cursor: first.cursor!,
			});
			expect([...first.refs, ...rest.refs], key).toEqual(all);
		}
	});

	it("finds nothing for an owner that is no account", async () => {
		for (const { key, owners } of datasets.all()) {
			if (!owners.includes("user")) continue;
			const owner = { kind: "user" as const, id: "not-an-account" };
			expect(
				(await datasets.list(key, { limit: 10, owner })).refs,
				key,
			).toEqual([]);
		}
	});

	it("keeps the data about an account's use out of the instance export", () => {
		expect(
			datasets
				.all()
				.filter((entry) => !entry.bulkExport)
				.map((entry) => entry.key),
		).toEqual([
			"core/stored-files",
			"core/user-groups",
			"core/sessions",
			"core/audit-log",
		]);
	});
});
