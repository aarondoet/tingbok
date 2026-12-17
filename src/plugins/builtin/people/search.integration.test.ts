import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { toPlainText } from "../../../lib/syntax/plain-text.ts";
import en from "./messages/en.json" with { type: "json" };
import searchEn from "../search/messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);
vi.mock("../search/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(searchEn)),
);

const PEOPLE = "builtin:people" as PluginId;
const SEARCH = "builtin:search" as PluginId;
const MANAGER = { kind: "user", id: "admin-1" } as const;

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const people = (await import("./manifest.ts")).default;
	const peopleServer = (await import("./server.ts")).default;
	const search = (await import("../search/manifest.ts")).default;
	const searchServer = (await import("../search/server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest: people,
				server: peopleServer as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: search,
				server: searchServer as never,
				migrations: fileURLToPath(
					new URL("../search/drizzle", import.meta.url),
				),
			},
		],
		database: databaseFromEnv(database.env),
		text: { toPlainText },
		users: [
			{
				id: "u-jane",
				username: "jane",
				name: "Jane Doe",
				email: "jane@example.org",
				locale: "en",
			},
		],
	});
	return async () => host.close();
});

/** Calls an action of the people plugin as a manager, in one transaction. */
async function ok<T = unknown>(
	name: string,
	input: Record<string, unknown> = {},
): Promise<T> {
	const action = host.action(PEOPLE, name)!;
	const out = (await host
		.db(PEOPLE)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		)) as { ok: true; value: T } | { ok: false; error: string };
	if (!out.ok) throw new Error(`${name} refused: ${out.error}`);
	return out.value;
}

/** Runs a hook point in a transaction and delivers the outbox events that follow from it. */
async function fire(point: string, payload: unknown) {
	await host
		.db(SEARCH)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}

/** The people entries of the index, by source key. */
async function peopleEntries() {
	const rows = await host.admin.unsafe<
		{
			source_key: string;
			access: string;
			title: string;
			body: string;
			facets: Record<string, unknown>;
			badges: unknown[];
		}[]
	>(
		`SELECT source_key, access, title, body, facets, badges FROM plugin_builtin_search.search_entry WHERE plugin_id = 'builtin:people' ORDER BY source_key`,
	);
	return new Map(rows.map((row) => [row.source_key, row]));
}

describe("people in the search index", () => {
	it("indexes a new person by name and handle, never by email or note", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Gunnar Gast",
			kind: "guest",
			handle: "gunnar",
			email: "gunnar.secret@example.org",
			note: "note-marker-7731",
		});
		await host.deliverEvents();

		const entry = (await peopleEntries()).get(
			`builtin:people/person:${personId}`,
		);
		expect(entry).toMatchObject({
			access: "public",
			title: "Gunnar Gast",
			facets: { kind: "guest", archived: false },
		});
		expect(entry?.body).toContain("gunnar");
		expect(entry?.body).not.toContain("secret");
		expect(entry?.body).not.toContain("note-marker");
	});

	it("follows a rename; an archived person stays findable with its badge; a restore clears it", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Ida Alt",
			kind: "contact",
		});
		await host.deliverEvents();
		await ok("updatePerson", { personId, displayName: "Ida Neu" });
		await host.deliverEvents();
		expect(
			(await peopleEntries()).get(`builtin:people/person:${personId}`)?.title,
		).toBe("Ida Neu");

		await ok("archivePerson", { personId });
		await host.deliverEvents();
		const archived = (await peopleEntries()).get(
			`builtin:people/person:${personId}`,
		);
		expect(archived?.facets).toMatchObject({ archived: true });
		expect(archived?.badges).toHaveLength(1);

		await ok("restorePerson", { personId });
		await host.deliverEvents();
		expect(
			(await peopleEntries()).get(`builtin:people/person:${personId}`)?.badges,
		).toHaveLength(0);
	});

	it("moves a merged person's entry to the surviving person", async () => {
		const from = await ok<{ personId: string }>("createPerson", {
			displayName: "Merle Quell",
			kind: "guest",
		});
		const into = await ok<{ personId: string }>("createPerson", {
			displayName: "Merle Ziel",
			kind: "guest",
		});
		await host.deliverEvents();
		await ok("mergePeople", {
			fromPersonId: from.personId,
			intoPersonId: into.personId,
		});
		await host.deliverEvents();

		const entries = await peopleEntries();
		expect(entries.has(`builtin:people/person:${from.personId}`)).toBe(false);
		expect(entries.get(`builtin:people/person:${into.personId}`)?.title).toBe(
			"Merle Ziel",
		);
	});

	it("removes the entry of a forgotten person", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Vergessen Gerne",
			kind: "guest",
		});
		await host.deliverEvents();
		await ok("forgetPerson", { personId });
		await host.deliverEvents();
		expect(
			(await peopleEntries()).has(`builtin:people/person:${personId}`),
		).toBe(false);
	});

	it("indexes groups when they change and rebuilds every entry in the full sync", async () => {
		const { groupId } = await ok<{ groupId: string }>("createGroup", {
			handle: "vorstand",
			displayName: "Vorstand",
		});
		await host.deliverEvents();
		await ok("updateGroup", { groupId, displayName: "Vorstand neu" });
		await host.deliverEvents();

		const groupEntry = await host.admin.unsafe<{ title: string }[]>(
			`SELECT title FROM plugin_builtin_search.search_entry WHERE source_key = 'builtin:people/group:${groupId}'`,
		);
		expect(groupEntry).toEqual([{ title: "Vorstand neu" }]);

		// A full sync writes the people (archived ones too) and the groups, and skips the forgotten.
		const { personId: kept } = await ok<{ personId: string }>("createPerson", {
			displayName: "Sync Behalten",
			kind: "contact",
		});
		await host.deliverEvents();
		const { personId: archived } = await ok<{ personId: string }>(
			"createPerson",
			{
				displayName: "Sync Archiv",
				kind: "contact",
			},
		);
		await ok("archivePerson", { personId: archived });
		const { personId: forgotten } = await ok<{ personId: string }>(
			"createPerson",
			{
				displayName: "Sync Vergessen",
				kind: "contact",
			},
		);
		await ok("forgetPerson", { personId: forgotten });
		await host.deliverEvents();
		await host.admin.unsafe(
			`DELETE FROM plugin_builtin_search.search_entry WHERE plugin_id = 'builtin:people'`,
		);
		await host.runJob(PEOPLE, "sync-search", {});

		const entries = await peopleEntries();
		expect(entries.has(`builtin:people/person:${kept}`)).toBe(true);
		expect(entries.has(`builtin:people/group:${groupId}`)).toBe(true);
		expect(entries.has(`builtin:people/person:${archived}`)).toBe(true);
		expect(entries.has(`builtin:people/person:${forgotten}`)).toBe(false);
	});

	it("badges an archived group and clears the badge when it is restored", async () => {
		const { groupId } = await ok<{ groupId: string }>("createGroup", {
			handle: "archiv",
			displayName: "Archivgruppe",
		});
		await host.deliverEvents();
		const source = `builtin:people/group:${groupId}`;
		const archivedRows = async () =>
			host.admin.unsafe<{ facets: { archived: boolean }; badges: unknown[] }[]>(
				`SELECT facets, badges FROM plugin_builtin_search.search_entry WHERE source_key = '${source}'`,
			);

		await ok("setGroupArchived", { groupId, archived: true });
		await host.deliverEvents();
		expect(await archivedRows()).toEqual([
			{
				facets: { archived: true },
				badges: [expect.objectContaining({ icon: "archive" })],
			},
		]);

		await ok("setGroupArchived", { groupId, archived: false });
		await host.deliverEvents();
		expect(await archivedRows()).toEqual([
			{ facets: { archived: false }, badges: [] },
		]);
	});

	it("queues a full sync when the search plugin is enabled and when its index is rebuilt", async () => {
		await fire("plugin.enable", { pluginId: SEARCH });
		expect(host.enqueued.map((job) => job.name)).toContain(
			"builtin:people/sync-search",
		);

		const queued = host.enqueued.length;
		await fire("builtin:search/rebuild", { runId: "run-1" });
		expect(host.enqueued.slice(queued).map((job) => job.name)).toContain(
			"builtin:people/sync-search",
		);
	});
});

describe("people search edge cases", () => {
	it("ignores a group change whose group no longer exists", async () => {
		await fire("builtin:people/people-group.changed", { groupId: "g-gone" });
		expect((await peopleEntries()).has("builtin:people/group:g-gone")).toBe(
			false,
		);
	});
});
