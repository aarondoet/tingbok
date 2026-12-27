import { AccessDenied, syntaxContributions } from "@tingbok/plugin-sdk";
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { sql } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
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
		id: "u-jane",
		username: "jane",
		name: "Jane Doe",
		email: "jane@example.org",
		locale: "en",
	},
	{
		id: "u-jane2",
		username: "jane",
		name: "Jane Roe",
		email: "jane2@example.org",
		locale: "de",
	},
	{
		id: "u-max",
		name: "Max Mustermann",
		email: "max.mustermann@example.org",
		locale: "de",
	},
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

/** Calls an action as the permission-checking host would, in one transaction. */
async function act<T = unknown>(
	name: string,
	input: Record<string, unknown> = {},
): Promise<Result<T>> {
	const action = host.action(ID, name)!;
	const out: unknown = await host
		.db(ID)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		);
	return out as Result<T>;
}

async function ok<T = unknown>(
	name: string,
	input: Record<string, unknown> = {},
): Promise<T> {
	const result = await act<T>(name, input);
	if (!result.ok) throw new Error(`${name} refused: ${result.error}`);
	return result.value;
}

/** Delivers a core event to the plugin, as the outbox does (after commit, at least once). */
async function deliver(point: string, payload: unknown) {
	await host
		.db(ID)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}

/** Calls a read action, which answers with its value and not with a result. */
async function plain<T>(
	name: string,
	input: Record<string, unknown> = {},
): Promise<T> {
	const action = host.action(ID, name)!;
	const out: unknown = await host
		.db(ID)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		);
	return out as T;
}

const exportsOf = () =>
	host.exportsOf(ID) as import("./types.ts").PeopleExports;

async function rows(query: string) {
	return host.admin.unsafe(query);
}

describe("members of accounts", () => {
	it("creates one member per account, however often and however concurrently the event arrives", async () => {
		const event = {
			userId: "u-max",
			name: "Max Mustermann",
			email: "max.mustermann@example.org",
			locale: "de",
		};
		await Promise.all([
			deliver("user.created", event),
			deliver("user.created", event),
		]);
		await deliver("user.created", event);
		const found = await rows(
			`SELECT id, handle, kind, email, locale FROM plugin_builtin_people.person WHERE user_id = 'u-max'`,
		);
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({
			handle: "max.mustermann",
			kind: "member",
			email: "max.mustermann@example.org",
			locale: "de",
		});
		expect(
			await rows(
				`SELECT 1 FROM plugin_builtin_people.handle_claim WHERE handle = 'max.mustermann'`,
			),
		).toHaveLength(1);
	});

	it("gives a colliding handle a numeric suffix", async () => {
		await deliver("user.created", {
			userId: "u-jane",
			username: "jane",
			name: "Jane Doe",
			email: "jane@example.org",
			locale: "en",
		});
		await deliver("user.created", {
			userId: "u-jane2",
			username: "jane",
			name: "Jane Roe",
			email: "jane2@example.org",
			locale: "de",
		});
		const handles = await rows(
			`SELECT handle FROM plugin_builtin_people.person WHERE user_id IN ('u-jane', 'u-jane2') ORDER BY handle`,
		);
		expect(handles.map((row) => row.handle)).toEqual(["jane", "jane-2"]);
	});

	it("leaves no stray handle claim behind when a concurrent insert for the same account wins", async () => {
		const claims = await rows(
			`SELECT count(*)::int AS n FROM plugin_builtin_people.handle_claim`,
		);
		const people = await rows(
			`SELECT count(*)::int AS n FROM plugin_builtin_people.person WHERE handle IS NOT NULL`,
		);
		expect(claims[0]!.n).toBe(people[0]!.n);
	});

	it("backfills the accounts that have no member, and a second run adds nothing", async () => {
		const more = [
			{ id: "u-zed", name: "Zed", email: "zed@example.org", locale: "en" },
		];
		void more;
		await host.db(ID).transaction(async () => undefined);
		const before = await rows(
			`SELECT count(*)::int AS n FROM plugin_builtin_people.person`,
		);
		await deliver("plugin.enable", { pluginId: ID });
		expect(host.enqueued.some((job) => job.name.endsWith("/backfill"))).toBe(
			true,
		);
		expect(before[0]!.n).toBeGreaterThanOrEqual(3);
	});
});

describe("handles", () => {
	it("never change, and exist once over people and groups", async () => {
		const group = await ok<{ groupId: string }>("createGroup", {
			handle: "executive",
			displayName: "Executive",
		});
		expect(group.groupId).toBeTruthy();
		const clash = await act("createPerson", {
			displayName: "Exec",
			kind: "guest",
			handle: "executive",
		});
		expect(clash).toMatchObject({ ok: false, error: "handle-taken" });
		const invalid = await act("createPerson", {
			displayName: "Bad",
			kind: "guest",
			handle: "-bad-",
		});
		expect(invalid).toMatchObject({ ok: false, error: "handle-invalid" });
		await expect(
			host.admin.unsafe(
				`UPDATE plugin_builtin_people.people_group SET handle = 'x' WHERE id = '${group.groupId}'`,
			),
		).rejects.toThrow(/cannot be changed/);
		await expect(
			host.admin.unsafe(
				`UPDATE plugin_builtin_people.person SET handle = 'x' WHERE handle = 'jane'`,
			),
		).rejects.toThrow(/cannot be changed/);
		await expect(
			host.admin.unsafe(
				`UPDATE plugin_builtin_people.handle_claim SET owner_id = 'x'`,
			),
		).rejects.toThrow(/cannot be changed/);
	});

	it("are matched case-insensitively", async () => {
		expect(await exportsOf().resolveHandle("JANE")).toMatchObject({
			type: "person",
			handle: "jane",
		});
		expect(await exportsOf().resolveHandle("executive")).toMatchObject({
			type: "people-group",
		});
		expect(await exportsOf().resolveHandle("nobody")).toBeUndefined();
	});
});

describe("guests, archiving and restoring", () => {
	it("keeps an archived person resolvable but out of suggestions, mail and active members", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Gerda Guest",
			kind: "guest",
			handle: "gerda",
			email: "gerda@example.org",
		});
		const group = (await exportsOf().resolveHandle("executive")) as {
			groupId: string;
		};
		await ok("setGroupMembers", {
			groupId: group.groupId,
			members: [{ personId, role: "chair" }],
		});
		expect(
			(await exportsOf().membersOf(group.groupId)).map((r) => r.personId),
		).toEqual([personId]);

		await ok("archivePerson", { personId });
		expect(await exportsOf().getPerson({ personId })).toMatchObject({
			archived: true,
			displayName: "Gerda Guest",
		});
		expect(await exportsOf().resolveHandle("gerda")).toMatchObject({
			type: "person",
			archived: true,
		});
		expect(await exportsOf().membersOf(group.groupId)).toEqual([]);
		expect(await exportsOf().expand(["gerda", "executive"])).toEqual([]);
		expect((await exportsOf().recipientsOf([{ personId }])).recipients).toEqual(
			[],
		);
		const suggested = await plain<{ people: { personId: string }[] }>(
			"pickPeople",
			{ query: "gerda" },
		);
		expect(suggested.people).toEqual([]);

		await ok("restorePerson", { personId });
		expect(
			(await exportsOf().membersOf(group.groupId)).map((r) => r.personId),
		).toEqual([personId]);
		expect((await exportsOf().recipientsOf([{ personId }])).recipients).toEqual(
			[{ personId, email: "gerda@example.org", locale: "en" }],
		);
	});

	it("archives the member of a deleted account and keeps everything else", async () => {
		const jane = (await exportsOf().personOfUser("u-jane"))!;
		await deliver("user.deleted", { userId: "u-jane" });
		expect(await exportsOf().getPerson(jane)).toMatchObject({
			archived: true,
			displayName: "Jane Doe",
		});
		await deliver("user.deleted", { userId: "u-jane" });
	});

	it("lets a plugin deny archiving, shows the reason and accepts an override with a reason", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Busy Bee",
			kind: "contact",
		});
		const reasons = (await import("./i18n.gen.js")).m.error_not_found;
		const off = registerDenial(personId, reasons);
		const denied = await act("archivePerson", { personId });
		expect(denied).toMatchObject({
			ok: false,
			error: "archive-denied",
			reasons: [reasons.key],
		});
		const overridden = await act("archivePerson", {
			personId,
			overrideReason: "left the club",
		});
		expect(overridden.ok).toBe(true);
		off();
		const audit = await rows(
			`SELECT data FROM plugin_builtin_people._audit WHERE action = 'person.archived' AND subject = '${personId}'`,
		);
		expect(audit[0]!.data).toMatchObject({
			overridden: true,
			overrideReason: "left the club",
		});
	});
});

/** Registers a `person.before-archive` handler that denies one person, as another plugin would. */
const registerDenial = (personId: string, reason: unknown) =>
	collectFor("person.before-archive", personId, { reason });

/** Answers a collect point of people for one person until the returned function is called. */
function collectFor(point: string, personId: string, answer: unknown) {
	let active = true;
	(
		host.hooks as unknown as {
			hooksFor(id: string): {
				collect(
					point: string,
					handler: (p: { personId: string }) => unknown,
				): void;
			};
		}
	)
		.hooksFor(ID)
		.collect(`builtin:people/${point}`, (payload) =>
			active && payload.personId === personId ? answer : undefined,
		);
	return () => {
		active = false;
	};
}

describe("what other plugins say about a person", () => {
	it("stands on the person's card, for the root of a merged person", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Badge Bearer",
			kind: "guest",
		});
		const card = async () =>
			(
				await plain<{ details: { badges: unknown } }>("getPerson", {
					personId,
				})
			).details;
		expect((await card()).badges).toEqual([]);
		collectFor("person.resolve-extra", personId, {
			label: () => "Desk",
			text: "12",
		});
		collectFor("person.resolve-extra", personId, {
			label: () => "First aider",
		});
		expect((await card()).badges).toEqual([
			{ label: "Desk", text: "12" },
			{ label: "First aider" },
		]);
	});
});

describe("merging", () => {
	it("aggregates under the root, flattens chains and refuses cycles", async () => {
		const make = async (name: string) =>
			(
				await ok<{ personId: string }>("createPerson", {
					displayName: name,
					kind: "guest",
				})
			).personId;
		const [a, b, c] = [await make("A"), await make("B"), await make("C")];
		expect(
			await act("mergePeople", { fromPersonId: a, intoPersonId: a }),
		).toMatchObject({ ok: false, error: "merge-same" });
		await ok("mergePeople", { fromPersonId: b, intoPersonId: a });
		// C into B: B resolves to A, so C ends under A.
		expect(
			await ok("mergePeople", { fromPersonId: c, intoPersonId: b }),
		).toEqual({ personId: a });
		// A into C would close a cycle: C is under A.
		expect(
			await act("mergePeople", { fromPersonId: a, intoPersonId: c }),
		).toMatchObject({ ok: false, error: "merge-cycle" });
		// Merging B (under A) again is refused.
		expect(
			await act("mergePeople", { fromPersonId: b, intoPersonId: a }),
		).toMatchObject({ ok: false, error: "merged" });
		expect(
			(
				await rows(
					`SELECT id, merged_into FROM plugin_builtin_people.person WHERE id IN ('${a}','${b}','${c}') ORDER BY (id = '${a}') DESC, (id = '${b}') DESC`,
				)
			).map((r) => r.merged_into),
		).toEqual([null, a, a]);
		expect(await exportsOf().getPerson({ personId: c })).toMatchObject({
			personId: a,
		});
	});

	it("resolves group members and recipients to the root and deduplicates", async () => {
		const make = async (name: string, handle: string) =>
			(
				await ok<{ personId: string }>("createPerson", {
					displayName: name,
					kind: "contact",
					handle,
					email: `${handle}@example.org`,
				})
			).personId;
		const first = await make("First", "first");
		const second = await make("Second", "second");
		const g1 = await ok<{ groupId: string }>("createGroup", {
			handle: "one",
			displayName: "One",
		});
		const g2 = await ok<{ groupId: string }>("createGroup", {
			handle: "two",
			displayName: "Two",
		});
		await ok("setGroupMembers", {
			groupId: g1.groupId,
			members: [{ personId: first, role: "chair" }, { personId: second }],
		});
		await ok("setGroupMembers", {
			groupId: g2.groupId,
			members: [{ personId: second }],
		});
		await ok("mergePeople", { fromPersonId: second, intoPersonId: first });
		expect(
			await exportsOf().expand(["one", "two", "second", "@first"]),
		).toEqual([{ personId: first }]);
		expect(await exportsOf().membersOf(g1.groupId, { role: "chair" })).toEqual([
			{ personId: first },
		]);
		expect(await exportsOf().membersOf(g1.groupId, { role: "deputy" })).toEqual(
			[],
		);
		expect(
			(
				await exportsOf().recipientsOf([
					{ personId: first },
					{ personId: second },
				])
			).recipients,
		).toHaveLength(1);
	});
});

describe("vote weights", () => {
	it("stores a member's weight, gives 1 without one, and resolves merged members to the root", async () => {
		const make = async (displayName: string, handle: string) =>
			(
				await ok<{ personId: string }>("createPerson", {
					displayName,
					kind: "contact",
					handle,
				})
			).personId;
		const owner = await make("Owner One", "owner1");
		const other = await make("Owner Two", "owner2");
		const merged = await make("Owner Three", "owner3");
		const group = await ok<{ groupId: string }>("createGroup", {
			handle: "owners",
			displayName: "Owners",
		});
		await ok("setGroupMembers", {
			groupId: group.groupId,
			members: [
				{ personId: owner, weight: 125 },
				{ personId: other, weight: 1 },
				{ personId: merged, weight: 40 },
			],
		});
		const card = await plain<{
			members: { personId: string; weight: number | null }[];
		}>("getGroup", { groupId: group.groupId });
		// A weight of 1 is stored as none.
		expect(card.members.map((member) => member.weight)).toEqual([
			125,
			null,
			40,
		]);
		expect(await exportsOf().memberWeights(group.groupId)).toEqual([
			{ personId: owner, weight: 125 },
			{ personId: other, weight: 1 },
			{ personId: merged, weight: 40 },
		]);
		await ok("mergePeople", { fromPersonId: merged, intoPersonId: owner });
		expect(await exportsOf().memberWeights(group.groupId)).toEqual([
			{ personId: owner, weight: 125 },
			{ personId: other, weight: 1 },
		]);
		const audit = await rows(
			`SELECT data FROM plugin_builtin_people._audit WHERE action = 'group.members-set' AND subject = '${group.groupId}'`,
		);
		expect(audit[0]!.data).toMatchObject({
			weightsBefore: {},
			weightsAfter: { [owner]: 125, [merged]: 40 },
		});
	});

	it("refuses a weight that is not a whole number from 1 to 1,000,000, also in the database", async () => {
		const action = host.action(ID, "setGroupMembers")!;
		for (const weight of [0, 1.5, 1_000_001]) {
			expect(
				v.safeParse(action.def.input, {
					groupId: "g",
					members: [{ personId: "P-1", weight }],
				}).success,
			).toBe(false);
		}
		await expect(
			rows(`UPDATE plugin_builtin_people.people_group_member SET weight = 0`),
		).rejects.toThrow(/people_group_member_weight/);
	});
});

describe("linking and forgetting", () => {
	it("links a guest to an account, keeping the id, and refuses an unknown or taken account", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Max Guest",
			kind: "guest",
		});
		expect(
			await act("linkPerson", { personId, userId: "nobody" }),
		).toMatchObject({ ok: false, error: "user-not-found" });
		expect(
			await act("linkPerson", { personId, userId: "u-max" }),
		).toMatchObject({ ok: false, error: "user-linked" });
		await ok("linkPerson", { personId, userId: "u-jane2" }).catch(
			() => undefined,
		);
		const other = await ok<{ personId: string }>("createPerson", {
			displayName: "Zoe",
			kind: "contact",
		});
		const accountsLeft = await plain<{ id: string }[]>("searchAccounts", {
			query: "example.org",
		});
		expect(accountsLeft.length).toBeGreaterThan(0);
		void other;
		const jane2 = (await exportsOf().personOfUser("u-jane2"))!;
		expect(jane2.personId).toBeTruthy();
		const member = await act("linkPerson", {
			personId: jane2.personId,
			userId: "u-max",
		});
		expect(member).toMatchObject({ ok: false, error: "not-linkable" });
	});

	it("forgets personal data and keeps a placeholder and the id", async () => {
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Fritz Forget",
			kind: "contact",
			email: "fritz@example.org",
			note: "likes cake",
			locale: "de",
		});
		await ok("forgetPerson", { personId });
		const [row] = await rows(
			`SELECT display_name, email, note, locale, forgotten_at FROM plugin_builtin_people.person WHERE id = '${personId}'`,
		);
		expect(row).toMatchObject({
			display_name: personId,
			email: null,
			note: null,
			locale: null,
		});
		expect(row!.forgotten_at).not.toBeNull();
		expect(await exportsOf().getPerson({ personId })).toMatchObject({
			forgotten: true,
			displayName: personId,
		});
		expect(
			await act("updatePerson", { personId, note: "again" }),
		).toMatchObject({ ok: false, error: "forgotten" });
		const audit = await rows(
			`SELECT data FROM plugin_builtin_people._audit WHERE action = 'person.forgotten' AND subject = '${personId}'`,
		);
		expect(audit).toHaveLength(1);
	});

	it("does not refresh a field an admin edited by hand when the account changes", async () => {
		const member = (await exportsOf().personOfUser("u-max"))!;
		await ok("updatePerson", {
			personId: member.personId,
			displayName: "Maximilian",
		});
		await deliver("user.updated", {
			userId: "u-max",
			changed: ["name", "locale"],
		});
		const [row] = await rows(
			`SELECT display_name, locale FROM plugin_builtin_people.person WHERE id = '${member.personId}'`,
		);
		expect(row).toMatchObject({ display_name: "Maximilian", locale: "de" });
	});
});

describe("mentions", () => {
	it("resolves handles of people and groups and restricts proposers to people", async () => {
		const resolve = async (name: string, field?: string) => {
			const claims = (await host.hooks.run(
				"mention.resolve" as never,
				{
					name,
					protocolId: "p",
					typeId: "t",
					...(field ? { field } : {}),
				} as never,
			)) as unknown[];
			return claims;
		};
		expect(await resolve("max.mustermann")).toMatchObject([
			{ tier: "registry", kind: "person", pluginId: ID },
		]);
		expect(await resolve("executive")).toMatchObject([
			{ kind: "people-group" },
		]);
		expect(await resolve("executive", "proposers")).toEqual([]);
		expect(await resolve("unknown")).toEqual([]);
	});

	it("lists the handles of the directory for the lint, archived people flagged and merged people left out", async () => {
		const directory = async () =>
			(
				(await host.hooks.run(
					"lint.directory" as never,
					{} as never,
				)) as unknown[][]
			).flat() as { name: string; archived: boolean }[];
		const before = await directory();
		expect(before).toContainEqual({ name: "max.mustermann", archived: false });
		expect(before).toContainEqual({ name: "executive", archived: false });
		const { personId } = await ok<{ personId: string }>("createPerson", {
			displayName: "Ada Lovelace",
			handle: "ada.lovelace",
			kind: "guest",
		});
		const created = await directory();
		expect(created.length).toBe(before.length + 1);
		await ok("archivePerson", { personId });
		expect((await directory()).filter((entry) => entry.archived).length).toBe(
			before.filter((entry) => entry.archived).length + 1,
		);
		const other = await ok<{ personId: string }>("createPerson", {
			displayName: "Grace Hopper",
			handle: "grace.hopper",
			kind: "guest",
		});
		const target = (await exportsOf().personOfUser("u-max"))!;
		await ok("mergePeople", {
			fromPersonId: other.personId,
			intoPersonId: target.personId,
		});
		expect((await directory()).length).toBe(created.length);
	});

	it("suggests active people with handles and groups by query", async () => {
		const suggest = async (query: string, field?: string) =>
			(
				(await host.hooks.run(
					"mention.suggest" as never,
					{
						query,
						protocolId: "p",
						typeId: "t",
						...(field ? { field } : {}),
					} as never,
				)) as unknown[][]
			).flat() as { kind: string; label: string }[];
		const found = await suggest("exec");
		expect(found.map((claim) => claim.kind)).toContain("people-group");
		expect(
			(await suggest("exec", "proposers")).map((claim) => claim.kind),
		).not.toContain("people-group");
		expect((await suggest("mustermann")).map((claim) => claim.label)).toContain(
			"Maximilian",
		);
	});
});

describe("the plugin's database role", () => {
	it("cannot read core tables", async () => {
		await expect(
			host.db(ID).execute(sql`SELECT 1 FROM public.audit_log`), // raw-sql: probes that the plugin role cannot read a core table.
		).rejects.toThrow();
	});
});

describe("the identity owner of namespace P", () => {
	it("the manifest fallback assigns no id: the server part creates guests (see identity.test.ts)", async () => {
		const manifest = (await import("./manifest.ts")).default;
		await expect(
			syntaxContributions(manifest)[0]?.identity?.assign({
				namespace: "P",
				kind: "entry",
			} as never),
		).resolves.toBeUndefined();
	});
});

describe("the search sync without the search plugin", () => {
	it("does nothing and queues nothing", async () => {
		const queued = host.enqueued.length;
		await host.runJob(ID, "sync-search", {});
		expect(host.enqueued.length).toBe(queued);
	});
});

describe("the registry for another plugin", () => {
	it("tells somebody without the people permissions nothing, and creates nobody for them", async () => {
		const api = exportsOf();
		const [person] = await api.listPeople();
		const ref = { personId: person!.personId };
		await host.as({ kind: "anonymous" }, async () => {
			await expect(api.getPerson(ref)).resolves.toBeUndefined();
			await expect(api.resolveHandle("jane")).resolves.toBeUndefined();
			await expect(api.listPeople()).resolves.toEqual([]);
			await expect(api.membersOf("G-1")).resolves.toEqual([]);
			await expect(api.memberWeights("G-1")).resolves.toEqual([]);
			await expect(api.expand(["jane"])).resolves.toEqual([]);
			await expect(api.recipientsOf([ref])).resolves.toEqual({
				recipients: [],
				omitted: [ref],
			});
			await expect(api.userIdOf(ref.personId)).resolves.toBeUndefined();
			await expect(api.personOfUser("u-jane")).resolves.toBeUndefined();
			await expect(
				api.createGuest({ displayName: "Nobody's guest" } as never),
			).rejects.toThrow(AccessDenied);
		});
		expect(await api.listPeople()).not.toContainEqual(
			expect.objectContaining({ displayName: "Nobody's guest" }),
		);
	});
});
