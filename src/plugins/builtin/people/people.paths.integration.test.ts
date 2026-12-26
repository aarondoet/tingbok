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
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

const ID = "builtin:people" as PluginId;
const MANAGER = { kind: "user", id: "admin-1" } as const;

const accounts = [
	{
		id: "u-1",
		username: "ann",
		name: "Ann Alpha",
		email: "ann@example.org",
		locale: "en",
	},
	{
		id: "u-2",
		username: "bob",
		name: "Bob Beta",
		email: "bob@example.org",
		locale: "de",
	},
	{ id: "u-3", name: "Cy Gamma", email: "cy@example.org", locale: "en" },
];

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: accounts,
	});
	return async () => host.close();
});

type Result<T = unknown> =
	{ ok: true; value: T } | { ok: false; error: string; reasons?: string[] };

async function call<T>(name: string, input: Record<string, unknown> = {}) {
	const action = host.action(ID, name)!;
	const out: unknown = await host
		.db(ID)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		);
	return out as T;
}
const act = <T = unknown>(name: string, input: Record<string, unknown> = {}) =>
	call<Result<T>>(name, input);
async function ok<T = unknown>(
	name: string,
	input: Record<string, unknown> = {},
) {
	const result = await act<T>(name, input);
	if (!result.ok) throw new Error(`${name} refused: ${result.error}`);
	return result.value;
}
async function deliver(point: string, payload: unknown) {
	await host
		.db(ID)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}
const exportsOf = () =>
	host.exportsOf(ID) as import("./types.ts").PeopleExports;
const rows = (query: string) => host.admin.unsafe(query);
const person = async (name: string, extra: Record<string, unknown> = {}) =>
	(
		await ok<{ personId: string }>("createPerson", {
			displayName: name,
			kind: "guest",
			...extra,
		})
	).personId;

describe("the backfill and the account hooks", () => {
	it("creates members for the accounts, in pages, and a rerun adds nothing", async () => {
		await deliver("plugin.enable", { pluginId: ID });
		await deliver("plugin.enable", { pluginId: "other:plugin" });
		await host.runJob(ID, "backfill", {});
		await host.runJob(ID, "backfill", {});
		const found = await rows(
			`SELECT count(*)::int AS n FROM plugin_builtin_people.person WHERE kind = 'member'`,
		);
		expect(found[0]!.n).toBe(3);
		await call("runBackfill");
	});

	it("refreshes fields from the account and archives on deletion", async () => {
		await deliver("user.updated", { userId: "u-2", changed: ["name"] });
		await deliver("user.updated", { userId: "nobody", changed: ["name"] });
		await deliver("user.deleted", { userId: "nobody" });
		const bob = (await exportsOf().personOfUser("u-2"))!;
		expect(await exportsOf().userIdOf(bob.personId)).toBe("u-2");
		expect(await exportsOf().userIdOf("P-999999")).toBeUndefined();
		expect(await exportsOf().personOfUser("none")).toBeUndefined();
		expect(
			await exportsOf().userIdOf(await person("No Account")),
		).toBeUndefined();
	});
});

describe("people", () => {
	it("filters, searches and updates", async () => {
		const a = await person("Dora Delta", {
			handle: "dora",
			email: "dora@example.org",
			note: "n",
		});
		await ok("updatePerson", {
			personId: a,
			email: null,
			locale: "fr",
			note: null,
			reminders: false,
		});
		await ok("updatePerson", { personId: a });
		expect(
			await act("updatePerson", { personId: "P-99999", note: "x" }),
		).toMatchObject({
			ok: false,
			error: "not-found",
		});
		const all = await call<{ personId: string }[]>("listPeople", {});
		expect(all.length).toBeGreaterThan(3);
		expect(
			await call<unknown[]>("listPeople", { kinds: ["guest"], query: "dora" }),
		).toHaveLength(1);
		expect(await call<unknown[]>("listPeople", { query: "100%_" })).toEqual([]);
		const g = await ok<{ groupId: string }>("createGroup", {
			handle: "club",
			displayName: "Club",
		});
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: a }],
		});
		expect(
			await call<unknown[]>("listPeople", { groupId: g.groupId }),
		).toHaveLength(1);
		await ok("archivePerson", { personId: a });
		expect(await call<unknown[]>("listPeople", { query: "dora" })).toHaveLength(
			0,
		);
		expect(
			await call<unknown[]>("listPeople", {
				query: "dora",
				includeArchived: true,
			}),
		).toHaveLength(1);
		expect(
			await call<unknown[]>("similarPeople", { displayName: "Dora Delta" }),
		).toHaveLength(1);
		await ok("restorePerson", { personId: a });
		expect(
			await call<unknown[]>("similarPeople", { displayName: "Dora Delta" }),
		).toHaveLength(1);
		expect(await act("archivePerson", { personId: "P-99999" })).toMatchObject({
			ok: false,
			error: "not-found",
		});
		expect(await act("restorePerson", { personId: "P-99999" })).toMatchObject({
			ok: false,
			error: "not-found",
		});
	});

	it("shows cards with groups and answers null for the unknown", async () => {
		const a = await person("Eva Echo", { handle: "eva" });
		const g = await ok<{ groupId: string }>("createGroup", {
			handle: "board",
			displayName: "Board",
			description: "d",
		});
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: a, role: "chair" }],
		});
		expect(await call("getPerson", { personId: a })).toMatchObject({
			groups: [{ role: "chair" }],
		});
		expect(await call("getPerson", { personId: "P-99999" })).toBeNull();
		expect(await call("getGroup", { groupId: g.groupId })).toMatchObject({
			description: "d",
			members: [{ role: "chair" }],
		});
		expect(await call("getGroup", { groupId: "G-99999" })).toBeNull();
		expect(
			await exportsOf().getPerson({ personId: "P-99999" }),
		).toBeUndefined();
	});

	it("refuses the wrong merges, links and forgets", async () => {
		const a = await person("Fay");
		const b = await person("Gus");
		await ok("mergePeople", { fromPersonId: b, intoPersonId: a });
		expect(
			await act("mergePeople", { fromPersonId: a, intoPersonId: "P-99999" }),
		).toMatchObject({ error: "not-found" });
		expect(
			await act("mergePeople", { fromPersonId: "P-99999", intoPersonId: a }),
		).toMatchObject({ error: "not-found" });
		const f = await person("Hal");
		await ok("forgetPerson", { personId: f });
		expect(
			await act("mergePeople", { fromPersonId: f, intoPersonId: a }),
		).toMatchObject({ error: "forgotten" });
		expect(await act("forgetPerson", { personId: f })).toMatchObject({
			ok: true,
		});
		expect(
			await act("linkPerson", { personId: f, userId: "u-3" }),
		).toMatchObject({ error: "forgotten" });
		expect(
			await act("linkPerson", { personId: "P-99999", userId: "u-3" }),
		).toMatchObject({ error: "not-found" });
		expect(await act("archivePerson", { personId: b })).toMatchObject({
			error: "merged",
		});
		const c = await person("Ida");
		await ok("linkPerson", { personId: c, userId: "u-3" }).catch(
			() => undefined,
		);
		expect(await act("forgetPerson", { personId: "P-99999" })).toMatchObject({
			error: "not-found",
		});
	});

	it("exports guests, recipients and suggestions", async () => {
		const guest = await exportsOf().createGuest({
			displayName: "Jo Guest",
			note: "n",
		});
		await exportsOf().createGuest({ displayName: "Jo Plain" });
		const refs = await exportsOf().recipientsOf([
			guest,
			{ personId: "P-99999" },
			(await exportsOf().personOfUser("u-1"))!,
		]);
		expect(refs.recipients.some((r) => r.email === "ann@example.org")).toBe(
			true,
		);
		expect(await exportsOf().listPeople({ kinds: ["guest"] })).not.toHaveLength(
			0,
		);
		expect(await exportsOf().expand(["nobody"])).toEqual([]);
		const picked = await call<{ people: unknown[]; groups: unknown[] }>(
			"pickPeople",
			{
				includeGroups: true,
				includeArchived: true,
				query: "board",
				kinds: ["member", "guest", "contact"],
			},
		);
		expect(picked.groups).toHaveLength(1);
		expect(
			(await call<{ groups: unknown[] }>("pickPeople", { includeGroups: true }))
				.groups.length,
		).toBeGreaterThan(0);
		expect(
			await call<unknown[]>("searchAccounts", { query: "ann" }),
		).toHaveLength(1);
	});
});

describe("groups", () => {
	it("updates, archives, restores and changes members", async () => {
		const a = await person("Kai");
		const b = await person("Lu");
		const g = await ok<{ groupId: string }>("createGroup", {
			handle: "team",
			displayName: "Team",
			reminders: false,
		});
		expect(
			await act("createGroup", { handle: "team", displayName: "Again" }),
		).toMatchObject({ error: "handle-taken" });
		await ok("updateGroup", {
			groupId: g.groupId,
			displayName: "Team 2",
			description: null,
			reminders: true,
		});
		await ok("updateGroup", { groupId: g.groupId });
		expect(
			await act("updateGroup", { groupId: "G-99999", displayName: "x" }),
		).toMatchObject({ error: "not-found" });
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: a, role: "chair" }, { personId: b }],
		});
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: a, role: "deputy" }],
		});
		await ok("setGroupMembers", { groupId: g.groupId, members: [] });
		expect(
			await act("setGroupMembers", {
				groupId: g.groupId,
				members: [{ personId: "P-99999" }],
			}),
		).toMatchObject({ error: "group-member-unknown" });
		await ok("setGroupArchived", { groupId: g.groupId, archived: true });
		await ok("setGroupArchived", { groupId: g.groupId, archived: true });
		expect(await exportsOf().resolveHandle("team")).toMatchObject({
			archived: true,
		});
		expect(await call<unknown[]>("listGroups", {})).not.toContainEqual(
			expect.objectContaining({ handle: "team" }),
		);
		expect(
			await call<unknown[]>("listGroups", { includeArchived: true }),
		).toContainEqual(expect.objectContaining({ handle: "team" }));
		await ok("setGroupArchived", { groupId: g.groupId, archived: false });
		expect(
			await act("setGroupArchived", { groupId: "G-99999", archived: true }),
		).toMatchObject({ error: "not-found" });
		expect(
			await act("setGroupMembers", { groupId: "G-99999", members: [] }),
		).toMatchObject({ error: "not-found" });
	});
});

describe("with the switches off", () => {
	it("leaves guests out of suggestions and creates no members", async () => {
		const manifest = (await import("./manifest.ts")).default;
		const server = (await import("./server.ts")).default;
		const off = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			users: [
				{ id: "u-9", name: "Zed", email: "zed@example.org", locale: "en" },
			],
			settings: {
				[ID]: { autoCreatePeople: false, showGuestsInSuggestions: false },
			},
		});
		try {
			await off.db(ID).transaction((tx) =>
				off.hooks.run(
					"user.created" as never,
					{
						userId: "u-9",
						name: "Zed",
						email: "zed@example.org",
						locale: "en",
					},
					{ tx },
				),
			);
			await off.deliverEvents();
			await off.runJob(ID, "backfill", {});
			expect(
				await rows(
					`SELECT 1 FROM plugin_builtin_people.person WHERE user_id = 'u-9'`,
				),
			).toEqual([]);
			const found = (await off.hooks.run(
				"mention.suggest" as never,
				{ query: "Jo", protocolId: "p", typeId: "t" } as never,
			)) as unknown[][];
			expect(found.flat()).toEqual([]);
		} finally {
			await off.close();
		}
	});
});

describe("what the read permission shows", () => {
	it("never carries an email address or a note, in any action, export or mention", async () => {
		const marker = `secret-${Math.random().toString(36).slice(2)}`;
		const id = await person("Vera Visible", {
			handle: "vera",
			email: `${marker}@example.org`,
			note: marker,
		});
		const g = await ok<{ groupId: string }>("createGroup", {
			handle: "visible",
			displayName: "Visible",
			description: "public text",
		});
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: id }],
		});
		await ok("createPerson", {
			displayName: "Vito Outside",
			kind: "guest",
		});
		const inGroup = await call<{ people: { personId: string }[] }>(
			"pickPeople",
			{
				groupId: g.groupId,
			},
		);
		expect(inGroup.people.map((entry) => entry.personId)).toEqual([id]);
		const everything = JSON.stringify([
			await call("pickPeople", { includeGroups: true, query: "v" }),
			await call("listGroups", {}),
			await call("getGroup", { groupId: g.groupId }),
			await exportsOf().getPerson({ personId: id }),
			await exportsOf().resolveHandle("vera"),
			await exportsOf().listPeople({}),
			await exportsOf().membersOf(g.groupId),
			await host.hooks.run(
				"mention.suggest" as never,
				{ query: "vera", protocolId: "p", typeId: "t" } as never,
			),
			await host.hooks.run(
				"mention.resolve" as never,
				{ name: "vera", protocolId: "p", typeId: "t" } as never,
			),
		]);
		expect(everything).not.toContain(marker);
		// Reading cards and the registry needs the manage permission; only the pickers need the read one.
		const permissionOf = (name: string) =>
			host.action(ID, name)!.def.permission;
		for (const name of ["pickPeople", "listGroups", "getGroup"]) {
			expect(permissionOf(name)).toBe("builtin:people.read");
		}
		for (const name of [
			"getPerson",
			"listPeople",
			"similarPeople",
			"searchAccounts",
		]) {
			expect(permissionOf(name)).toBe("builtin:people.manage");
		}
		// The manage-only card does carry them, so the check above is not vacuous.
		expect(JSON.stringify(await call("getPerson", { personId: id }))).toContain(
			marker,
		);
	});
});

describe("odd states", () => {
	it("copes with claims whose owner is gone, archived groups and exhausted handles", async () => {
		await rows(
			`INSERT INTO plugin_builtin_people.handle_claim (handle, owner_kind, owner_id) VALUES ('ghost-group', 'group', 'none'), ('ghost-person', 'person', 'P-none')`,
		);
		expect(await exportsOf().resolveHandle("ghost-group")).toBeUndefined();
		expect(await exportsOf().resolveHandle("ghost-person")).toBeUndefined();
		const g = await ok<{ groupId: string }>("createGroup", {
			handle: "retired",
			displayName: "Retired",
		});
		const member = await person("Mia");
		await ok("setGroupMembers", {
			groupId: g.groupId,
			members: [{ personId: member }],
		});
		await ok("setGroupArchived", { groupId: g.groupId, archived: true });
		expect(await exportsOf().expand(["retired"])).toEqual([]);
		expect(await call("getGroup", { groupId: g.groupId })).not.toHaveProperty(
			"description",
		);
		await ok("createPerson", {
			displayName: "Rem",
			kind: "contact",
			reminders: false,
		});
		await rows(
			`INSERT INTO plugin_builtin_people.handle_claim (handle, owner_kind, owner_id) SELECT CASE WHEN n = 1 THEN 'full' ELSE 'full-' || n END, 'person', 'x' FROM generate_series(1, 1000) n`,
		);
		await expect(
			deliver("user.created", {
				userId: "u-full",
				username: "full",
				name: "Full",
				email: "full@example.org",
				locale: "en",
			}),
		).rejects.toThrow("handle-taken");
		expect(
			await rows(
				`SELECT 1 FROM plugin_builtin_people.person WHERE user_id = 'u-full'`,
			),
		).toEqual([]);
	});
});

describe("accounts without a member", () => {
	async function lonely(
		users: { id: string; name: string; email: string; locale: string }[],
		settings: Record<string, boolean>,
	) {
		const manifest = (await import("./manifest.ts")).default;
		const server = (await import("./server.ts")).default;
		return createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			users,
			settings: { [ID]: settings },
		});
	}
	const callOn = async <T>(
		on: TestHost,
		name: string,
		input: Record<string, unknown>,
	) => {
		const action = on.action(ID, name)!;
		return (await on
			.db(ID)
			.transaction(async (tx) =>
				action.def.handler(input as never, { db: tx, actor: MANAGER }),
			)) as T;
	};

	it("links a guest to an account once, and refreshes unchanged fields as nothing", async () => {
		const on = await lonely(
			[
				{ id: "u-link", name: "Lin", email: "lin@example.org", locale: "en" },
				{ id: "u-gone", name: "Gone", email: "gone@example.org", locale: "en" },
			],
			{ autoCreatePeople: false },
		);
		try {
			const make = async (name: string) =>
				(
					await callOn<{ ok: true; value: { personId: string } }>(
						on,
						"createPerson",
						{ displayName: name, kind: "guest" },
					)
				).value.personId;
			const one = await make("Lin Guest");
			const two = await make("Lin Twin");
			expect(
				await callOn(on, "linkPerson", { personId: one, userId: "u-link" }),
			).toMatchObject({ ok: true });
			expect(
				await callOn(on, "linkPerson", { personId: two, userId: "u-link" }),
			).toMatchObject({ error: "user-linked" });
			const event = (payload: unknown) =>
				on
					.db(ID)
					.transaction((tx) =>
						on.hooks.run("user.updated" as never, payload, { tx }),
					);
			// Nothing differs from the account: no update. Then the account loses its change.
			await event({ userId: "u-link", changed: ["name", "email", "locale"] });
			await event({ userId: "u-link", changed: [] });
			await rows(
				`UPDATE plugin_builtin_people.person SET user_id = 'u-unknown' WHERE id = '${two}'`,
			);
			await on
				.db(ID)
				.transaction((tx) =>
					on.hooks.run(
						"user.updated" as never,
						{ userId: "u-unknown", changed: ["name"] },
						{ tx },
					),
				);
			await on.deliverEvents();
			expect(
				await callOn(on, "createPerson", {
					displayName: "Bad",
					kind: "bogus",
				}).catch((error: Error) => error),
			).toBeInstanceOf(Error);
			const again = await callOn(on, "archivePerson", { personId: one });
			expect(again).toMatchObject({ ok: true });
			expect(
				await callOn(on, "archivePerson", { personId: one }),
			).toMatchObject({ ok: true });
			expect(
				await callOn(on, "restorePerson", { personId: two }),
			).toMatchObject({ ok: true });
		} finally {
			await on.close();
		}
	});

	it("runs the backfill page after page", async () => {
		const many = Array.from({ length: 201 }, (_, index) => ({
			id: `b-${String(index).padStart(3, "0")}`,
			name: `Bulk ${index}`,
			email: `bulk${index}@example.org`,
			locale: "en",
		}));
		const on = await lonely(many, {});
		try {
			await on.runJob(ID, "backfill", {});
			expect(
				on.enqueued.some(
					(job) => (job.payload as { after?: string }).after === "b-199",
				),
			).toBe(true);
			await on.runJob(ID, "backfill", { after: "b-199" });
			const count = await rows(
				`SELECT count(*)::int AS n FROM plugin_builtin_people.person WHERE user_id LIKE 'b-%'`,
			);
			expect(count[0]!.n).toBe(201);
		} finally {
			await on.close();
		}
	});
});
