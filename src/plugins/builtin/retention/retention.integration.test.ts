import type {
	DatasetDefinition,
	DatasetOwners,
	PluginId,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import attendanceManifest from "../attendance/manifest.ts";
import { attendance } from "../attendance/schema.ts";
import attendanceServer from "../attendance/server.ts";
import peopleManifest from "../people/manifest.ts";
import { person } from "../people/schema.ts";
import peopleServer from "../people/server.ts";
import { duePages } from "./due.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { type RunDeps, work } from "./runs.ts";
import { hold, mark, policy, run } from "./schema.ts";
import server from "./server.ts";
import { heldOf } from "./service.ts";
import type { Policy } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_retention_", Object.keys(en)),
);

const ID = "builtin:retention" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const ATTENDANCE = "builtin:attendance" as PluginId;
const NOW = Temporal.Now.instant();
const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });
const admin = { kind: "user" as const, id: "u-admin" };

const database = await useTestDatabase();
const plugin = (
	folder: string,
	manifestOf: unknown,
	serverOf: unknown,
): TestPlugin => ({
	manifest: manifestOf as never,
	server: serverOf as never,
	migrations: fileURLToPath(new URL(`../${folder}/drizzle`, import.meta.url)),
});
const own = plugin("retention", manifest, server);
const registry = [
	plugin("people", peopleManifest, peopleServer),
	plugin("attendance", attendanceManifest, attendanceServer),
];

type Item = { id: string; age: number; owners?: DatasetOwners };

/** A dataset over a list in memory: a purge removes the items, except on a dry run. */
function memory(
	name: string,
	items: Item[],
	options: {
		refuse?: (id: string) => boolean;
		fail?: (id: string) => boolean;
		owners?: DatasetDefinition["owners"];
		purge?: false;
		title?: (id: string) => string;
		/** Gone when it is read, though it was listed. */
		gone?: (id: string) => boolean;
	} = {},
) {
	const calls: { ids: readonly string[]; dryRun: boolean }[] = [];
	const definition: DatasetDefinition = {
		name,
		label: Object.assign(() => name, {
			key: name,
			parts: () => [name],
		}) as never,
		owners: options.owners ?? [],
		schemaVersion: 1,
		schema: v.object({}),
		list: async ({ cursor, limit, olderThan }) => {
			const all = items
				.filter((item) => cursor === undefined || item.id > cursor)
				.toSorted((a, b) => (a.id < b.id ? -1 : 1));
			const refs = all.slice(0, limit).map((item) => ({
				id: item.id,
				at: daysAgo(item.age),
				owners: item.owners ?? {},
			}));
			return {
				refs: refs.filter(
					(ref) =>
						olderThan === undefined ||
						Temporal.Instant.compare(ref.at, olderThan) < 0,
				),
				...(all.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		export: async (ids) =>
			items
				.filter((item) => ids.includes(item.id) && !options.gone?.(item.id))
				.map((item) => ({
					id: item.id,
					at: daysAgo(item.age),
					owners: item.owners ?? {},
					data: {},
				})),
		...(options.title ? { title: ({ id }) => options.title!(id) } : {}),
		...(options.purge === false
			? {}
			: {
					purge: {
						effect: "delete",
						run: async (ids, { dryRun }) => {
							calls.push({ ids, dryRun });
							if (!dryRun && ids.some((id) => options.fail?.(id))) {
								throw new Error("cannot be purged");
							}
							const gone = ids.filter(
								(id) =>
									items.some((item) => item.id === id) && !options.refuse?.(id),
							);
							if (!dryRun) {
								for (const id of gone) {
									items.splice(
										items.findIndex((item) => item.id === id),
										1,
									);
								}
							}
							return gone;
						},
					},
				}),
	};
	return { definition, calls, items };
}

let host: TestHost;
afterEach(async () => {
	await host?.close();
});

async function start(
	coreDatasets: DatasetDefinition[],
	options: Partial<Parameters<typeof createTestHost>[0]> = {},
) {
	host = await createTestHost({
		plugins: [own],
		database: databaseFromEnv(database.env),
		coreDatasets,
		users: [
			{ id: "u-admin", name: "Ada", email: "ada@example.org", locale: "en" },
		],
		types: [
			{ id: "board", name: "Board" },
			{ id: "staff", name: "Staff" },
		],
		protocols: [],
		...options,
	});
	expect([...host.failures]).toEqual([]);
	const db = host.db(ID);
	for (const table of [policy, mark, hold, run]) await db.delete(table);
	if (options.plugins !== undefined) {
		await host.db(ATTENDANCE).delete(attendance);
		await host.db(PEOPLE).delete(person);
	}
	return db;
}

/** Calls an action as its host does: in a transaction, its answer read through the output schema. */
async function call<T = Record<string, unknown>>(
	name: string,
	input: Record<string, unknown> = {},
	actor: { kind: string; id?: string } = admin,
): Promise<T> {
	const { def } = host.action(ID, name)!;
	const parsed = v.parse(def.input, input);
	const answer = await host
		.db(ID)
		.transaction((db) =>
			Promise.resolve(def.handler(parsed as never, { db, actor } as never)),
		);
	return v.parse(def.output!, answer) as T;
}

const rule = (days: number | null, rest: Partial<Policy> = {}): Policy => ({
	typeId: "",
	status: "",
	days,
	...rest,
});
const save = (dataset: string, policies: Policy[]) =>
	call("savePolicies", { dataset, policies });
const startRun = (payload = {}) => host.runJob(ID, "run", payload);
/** Moves the marks into the past, so that their grace period is over. */
const age = (days: number) =>
	host
		.db(ID)
		.update(mark)
		.set({ at: daysAgo(days) });
const marks = async (state: "marked" | "exempt" = "marked") =>
	(await call<{ marks: { recordId: string }[] }>("marks", { state })).marks.map(
		(entry) => entry.recordId,
	);
const lastRun = async () =>
	(await call<{ runs: { state: string; counts: object }[] }>("overview"))
		.runs[0];

describe("a dataset with an age", () => {
	it("marks what is due, waits for the grace period, and purges it", async () => {
		const notes = memory("notes", [
			{ id: "new", age: 10 },
			{ id: "old", age: 100 },
		]);
		await start([notes.definition]);
		await startRun();
		expect(await marks()).toEqual([]);

		expect(await save("core/notes", [rule(90)])).toEqual({});
		await startRun();
		expect(await marks()).toEqual(["old"]);
		expect(await lastRun()).toMatchObject({
			state: "done",
			manual: false,
			counts: { "core/notes": { marked: 1, purged: 0, released: 0 } },
		});

		// Not one day too early.
		await age(29);
		await startRun();
		expect(notes.items.map((item) => item.id)).toEqual(["new", "old"]);
		await age(31);
		await startRun({ requestedBy: "u-admin" });
		expect(notes.items.map((item) => item.id)).toEqual(["new"]);
		expect(await marks()).toEqual([]);
		expect(await lastRun()).toMatchObject({
			manual: true,
			counts: { "core/notes": { marked: 0, purged: 1, released: 0 } },
		});
		expect(host.purges).toEqual([
			{ plugin: ID, dataset: "core/notes", count: 1 },
		]);
	});

	it("previews exactly what the run marks, and changes nothing", async () => {
		const items = Array.from({ length: 450 }, (_, index) => ({
			id: `n-${String(index).padStart(3, "0")}`,
			age: index % 3 === 0 ? 10 : 100,
		}));
		const notes = memory("notes", items, {
			refuse: (id) => id.endsWith("7"),
			title: (id) => `Note ${id}`,
		});
		await start([notes.definition]);
		const preview = await call<{ due: number; samples: string[] }>("preview", {
			dataset: "core/notes",
			policies: [rule(90)],
		});
		expect(preview.samples).toHaveLength(10);
		expect(preview.samples[0]).toBe("Note n-001");
		expect(notes.calls.every(({ dryRun }) => dryRun)).toBe(true);
		expect(await marks()).toEqual([]);

		await save("core/notes", [rule(90)]);
		await startRun();
		const marked = await host.db(ID).select().from(mark);
		expect(marked).toHaveLength(preview.due);
		await age(31);
		await startRun();
		expect(items.length).toBe(450 - preview.due);
	});

	it("releases a record that is no longer due, and drops the exemption of one that is gone", async () => {
		const notes = memory("notes", [
			{ id: "a", age: 100 },
			{ id: "b", age: 100 },
			{ id: "c", age: 100 },
		]);
		await start([notes.definition]);
		await save("core/notes", [rule(90)]);
		await startRun();
		for (const recordId of ["b", "c"]) {
			await call("setExempt", {
				dataset: "core/notes",
				recordId,
				exempt: true,
			});
		}
		notes.items[0]!.age = 1;
		notes.items.splice(1, 1);
		await age(31);
		await startRun();
		expect(await marks()).toEqual([]);
		expect(await marks("exempt")).toEqual(["c"]);
		expect(notes.items.map((item) => item.id)).toEqual(["a", "c"]);
		expect(await lastRun()).toMatchObject({
			counts: { "core/notes": { released: 1, purged: 0 } },
		});
	});

	it("keeps an exempt record until the exemption is lifted, and then gives it a new grace period", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		await start([notes.definition]);
		await save("core/notes", [rule(90)]);
		await startRun();
		const record = { dataset: "core/notes", recordId: "a" };
		expect(await call("setExempt", { ...record, exempt: true })).toEqual({});
		expect(await call("setExempt", { ...record, exempt: true })).toEqual({
			refused: "not-found",
		});
		await age(1000);
		await startRun();
		expect(notes.items).toHaveLength(1);
		expect(await call("setExempt", { ...record, exempt: false })).toEqual({});
		await startRun();
		expect(await marks()).toEqual(["a"]);
		expect(notes.items).toHaveLength(1);
	});

	it("starts the grace period anew when the rules change, and stops at once without rules", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		await start([notes.definition]);
		await save("core/notes", [rule(90)]);
		await startRun();
		await age(31);
		await save("core/notes", [rule(80)]);
		expect(await marks()).toEqual([]);
		await startRun();
		await age(31);
		await save("core/notes", []);
		await startRun();
		expect(notes.items).toHaveLength(1);
	});

	it("tries each record alone when a batch fails, and says so", async () => {
		const notes = memory(
			"notes",
			[
				{ id: "a", age: 100 },
				{ id: "bad", age: 100 },
				{ id: "c", age: 100 },
			],
			{ fail: (id) => id === "bad" },
		);
		await start([notes.definition]);
		await save("core/notes", [rule(90)]);
		await startRun();
		await age(31);
		await startRun();
		expect(notes.items.map((item) => item.id)).toEqual(["bad"]);
		expect(await marks()).toEqual(["bad"]);
		expect(await lastRun()).toMatchObject({
			state: "failed",
			counts: { "core/notes": { purged: 2, failed: 1 } },
		});
		// Alone in its batch, it stays marked as well.
		await startRun();
		expect(await marks()).toEqual(["bad"]);
		expect(await lastRun()).toMatchObject({
			state: "failed",
			counts: { "core/notes": { purged: 0, failed: 1 } },
		});
	});

	it("goes on with the other datasets when one cannot be read, and keeps its marks", async () => {
		const broken = memory("broken", [{ id: "x", age: 100 }]);
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		await start([broken.definition, notes.definition]);
		await save("core/broken", [rule(90)]);
		await save("core/notes", [rule(90)]);
		await startRun();
		broken.definition.list = async () => {
			throw new Error("unreadable");
		};
		await age(31);
		await startRun();
		expect(notes.items).toEqual([]);
		expect(await marks()).toEqual(["x"]);
		expect(await lastRun()).toMatchObject({
			state: "failed",
			counts: { "core/broken": { error: true }, "core/notes": { purged: 1 } },
		});
	});

	it("forgets the marks of a dataset whose plugin is off, but not the exemptions", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		const db = await start([notes.definition]);
		await db.insert(mark).values([
			{ dataset: "x:off/data", recordId: "1", state: "marked", at: NOW },
			{ dataset: "x:off/data", recordId: "2", state: "exempt", at: NOW },
		]);
		expect(await marks()).toEqual(["1"]);
		await startRun();
		expect(await marks()).toEqual([]);
		expect(await marks("exempt")).toEqual(["2"]);
	});
});

describe("protocols", () => {
	const protocolOf = (
		id: string,
		typeId: string,
		status: "planned" | "draft" | "publishing" | "published",
	) => ({ id, slug: id, typeId, status, publicText: "", internalText: "" });
	const board = (id: string, age: number) => ({
		id,
		age,
		owners: { protocol: [id], meetingType: ["board"] },
	});
	const owners = ["protocol", "meetingType"] as const;

	it("follow the rule of their status and of their type, never while they are published", async () => {
		const protocols = memory(
			"protocols",
			[
				board("draft-old", 400),
				board("draft-new", 100),
				board("gone", 9000),
				board("planned", 9000),
				board("publishing", 9000),
				board("published", 9000),
				{
					...board("staff", 9000),
					owners: { protocol: ["staff"], meetingType: ["staff"] },
				},
			],
			{ owners },
		);
		await start([protocols.definition], {
			protocols: [
				protocolOf("draft-old", "board", "draft"),
				protocolOf("draft-new", "board", "draft"),
				protocolOf("planned", "board", "planned"),
				protocolOf("publishing", "board", "publishing"),
				protocolOf("published", "board", "published"),
				protocolOf("staff", "staff", "draft"),
			],
		});
		await save("core/protocols", [
			rule(365, { status: "draft" }),
			rule(null, { status: "draft", typeId: "staff" }),
			rule(3650, { status: "published" }),
		]);
		await startRun();
		expect(await marks()).toEqual(["draft-old", "published"]);
	});

	it("are kept by a legal hold against every deletion, until it is lifted", async () => {
		const protocols = memory(
			"protocols",
			[board("p-1", 400), board("p-2", 400)],
			{ owners },
		);
		const sheets = memory(
			"sheets",
			[{ id: "s-1", age: 400, owners: { protocol: ["p-1"] } }],
			{ owners: ["protocol"] },
		);
		await start([protocols.definition, sheets.definition], {
			protocols: [
				{ ...protocolOf("p-1", "board", "draft"), date: "2026-01-07" },
				protocolOf("p-2", "board", "draft"),
			],
		});
		await save("core/protocols", [rule(365, { status: "draft" })]);
		await save("core/sheets", [rule(365)]);
		await startRun();
		expect(await marks()).toEqual(["p-1", "p-2", "s-1"]);

		expect(
			await call("findProtocols", { typeId: "board", date: "2026-01-07" }),
		).toEqual([{ id: "p-1", slug: "p-1" }]);
		expect(await call("setHold", { protocolId: "p-9", reason: "x" })).toEqual({
			refused: "unknown-protocol",
		});
		const held = { protocolId: "p-1", reason: " Lawsuit " };
		expect(await call("setHold", held)).toEqual({});
		expect(await call("setHold", held)).toEqual({ refused: "already-held" });
		expect((await call<{ holds: object[] }>("overview")).holds).toMatchObject([
			{ protocolId: "p-1", title: "p-1", reason: "Lawsuit", by: "Ada" },
		]);
		const remove = (protocolId: string) =>
			host.hooks.run("protocol.delete", { protocolId, typeId: "board" });
		await expect(remove("p-1")).rejects.toThrow(/hold_veto/);
		await expect(remove("p-2")).resolves.toBeDefined();

		await age(31);
		await startRun();
		expect(protocols.items.map((item) => item.id)).toEqual(["p-1"]);
		expect(sheets.items).toHaveLength(1);

		expect(await call("liftHold", { protocolId: "p-1" })).toEqual({});
		expect(await call("liftHold", { protocolId: "p-1" })).toEqual({
			refused: "not-found",
		});
		await expect(remove("p-1")).resolves.toBeDefined();
	});

	it("names a hold by the protocol's id and without a person when both are gone", async () => {
		const db = await start([]);
		await db.insert(hold).values([
			{ protocolId: "p-1", reason: "a", createdBy: null, createdAt: NOW },
			{
				protocolId: "p-2",
				reason: "b",
				createdBy: "u-gone",
				createdAt: daysAgo(1),
			},
		]);
		const { holds } = await call<{ holds: object[] }>("overview");
		expect(holds).toEqual([
			{ protocolId: "p-1", title: "p-1", reason: "a", at: expect.any(String) },
			{ protocolId: "p-2", title: "p-2", reason: "b", at: expect.any(String) },
		]);
	});
});

describe("people", () => {
	it("are forgotten only when archived, and when nothing names them, also under an id they were merged from", async () => {
		await start([], { plugins: [...registry, own] });
		const base = {
			displayName: "Name",
			kind: "contact" as const,
			createdBy: "u",
			createdAt: daysAgo(900),
		};
		const archivedAt = daysAgo(800);
		await host
			.db(PEOPLE)
			.insert(person)
			.values([
				{ ...base, id: "P-1" },
				{ ...base, id: "P-2", archivedAt },
				{ ...base, id: "P-3", archivedAt },
				{ ...base, id: "P-4", archivedAt },
				{ ...base, id: "P-5", mergedInto: "P-4" },
			]);
		await host
			.db(ATTENDANCE)
			.insert(attendance)
			.values([
				{
					protocolId: "r-1",
					position: 0,
					personId: "P-3",
					displayName: "Three",
				},
				{
					protocolId: "r-1",
					position: 1,
					personId: "P-5",
					displayName: "Five",
				},
				// Someone the registry does not know.
				{
					protocolId: "r-1",
					position: 2,
					personId: "P-99",
					displayName: "Nobody",
				},
			]);
		// The attendance of a protocol that is gone is not listed, so the reference needs the protocol.
		await host.close();
		host = await createTestHost({
			plugins: [...registry, own],
			database: databaseFromEnv(database.env),
			protocols: [
				{ id: "r-1", typeId: "board", publicText: "", internalText: "" },
			],
			types: [],
		});
		await save("builtin:people/people", [rule(365)]);
		await startRun();
		expect(await marks()).toEqual(["P-2"]);
		await age(31);
		await startRun();
		const rows = await host.db(PEOPLE).select().from(person);
		expect(
			rows.filter((row) => row.forgottenAt !== null).map((row) => row.id),
		).toEqual(["P-2"]);
	});
});

describe("the runs", () => {
	/** The run's own dependencies over the host's datasets, with a clock and a time budget of the test. */
	function depsOf(
		dataset: ReturnType<typeof memory>,
		clock: () => Temporal.Instant,
		finished: RunDeps["finished"] = async () => {},
	): RunDeps {
		const db = host.db(ID);
		return {
			db,
			datasets: {
				...host.datasets,
				all: () =>
					host.datasets
						.all()
						.filter((entry) => entry.key === `core/${dataset.definition.name}`),
			},
			protocols: { get: async () => undefined },
			held: (ids) => heldOf(db, ids),
			refused: async () => false,
			purged: async () => {},
			personOf: async (id) => id,
			now: clock,
			graceDays: async () => 30,
			newId: () => crypto.randomUUID(),
			logger: { warn: () => {}, error: () => {} },
			finished,
		};
	}

	it("are continued by the next job when one job's time is up, with the same result", async () => {
		const items = Array.from({ length: 450 }, (_, index) => ({
			id: `n-${String(index).padStart(3, "0")}`,
			age: 100,
		}));
		const notes = memory("notes", items);
		const db = await start([notes.definition]);
		await db.insert(policy).values({ dataset: "core/notes", days: 90 });
		// Every look at the clock takes three minutes, so a job ends after a page.
		let ticks = 0;
		const slow = depsOf(notes, () => NOW.add({ minutes: 3 * ticks++ }));
		const outcomes: string[] = [];
		do outcomes.push(await work(slow));
		while (outcomes.at(-1) !== "finished" && outcomes.length < 20);
		expect(outcomes.at(-1)).toBe("finished");
		expect(outcomes.length).toBeGreaterThan(1);
		const runs = await db.select().from(run);
		expect(runs).toHaveLength(1);
		expect(runs[0]).toMatchObject({
			state: "done",
			leaseBy: null,
			counts: { "core/notes": { marked: 450, purged: 0, released: 0 } },
		});
	});

	it("are worked on by one job at a time, and taken over when its lease has ended", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		const db = await start([notes.definition]);
		await db.insert(policy).values({ dataset: "core/notes", days: 90 });
		await db.insert(run).values({
			id: "run-1",
			state: "running",
			startedAt: NOW,
			finished: [],
			counts: {},
			leaseBy: "crashed",
			leaseUntil: NOW.add({ minutes: 5 }),
		});
		expect(await work(depsOf(notes, () => NOW))).toBe("busy");
		const later = () => NOW.add({ minutes: 6 });
		expect(await work(depsOf(notes, later))).toBe("finished");
		expect(await db.select().from(run)).toMatchObject([
			{ id: "run-1", state: "done" },
		]);
		expect(await marks()).toEqual(["a"]);
	});

	it("stop when another job has taken them over, and leave the rest to it", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		const db = await start([notes.definition]);
		await db.insert(policy).values({ dataset: "core/notes", days: 90 });
		const deps = depsOf(notes, () => NOW);
		const list = notes.definition.list;
		notes.definition.list = async (query, context) => {
			await db.update(run).set({ leaseBy: "other" });
			return list(query, context);
		};
		expect(await work(deps)).toBe("busy");
		expect(await db.select().from(run)).toMatchObject([
			{ state: "running", leaseBy: "other" },
		]);
	});

	it("give the lease back when they fail, so that the job's next try goes on", async () => {
		const notes = memory("notes", []);
		const db = await start([notes.definition]);
		let fails = true;
		const deps = depsOf(
			notes,
			() => NOW,
			async () => {
				if (fails) throw new Error("no audit log");
			},
		);
		await expect(work(deps)).rejects.toThrow("no audit log");
		expect(await db.select().from(run)).toMatchObject([
			{ state: "running", leaseBy: null, leaseUntil: null },
		]);
		fails = false;
		expect(await work(deps)).toBe("finished");
	});

	it("queue the next job when one job's time is up", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		const other = memory("other", []);
		await start([notes.definition, other.definition]);
		// The first dataset takes longer than a job may work.
		const clock = vi.spyOn(Temporal.Now, "instant");
		let ticks = 0;
		clock.mockImplementation(() => NOW.add({ minutes: 9 * ticks++ }));
		try {
			await startRun({ requestedBy: "u-admin" });
		} finally {
			clock.mockRestore();
		}
		expect(host.enqueued).toContainEqual({
			name: `${ID}/run`,
			payload: {},
			key: "run",
		});
	});

	it("keep the newest hundred in the log", async () => {
		const db = await start([]);
		await db.insert(run).values(
			Array.from({ length: 105 }, (_, index) => ({
				id: `run-${index}`,
				state: "done" as const,
				startedAt: daysAgo(200 - index),
				finished: [],
				counts: {},
			})),
		);
		await startRun();
		const rows = await db.select({ id: run.id }).from(run);
		expect(rows).toHaveLength(100);
		expect(rows.map((row) => row.id)).not.toContain("run-5");
		expect(rows.map((row) => row.id)).toContain("run-6");
	});
});

describe("the schedule", () => {
	const scheduled = () =>
		host.enqueued.filter((job) => job.name === `${ID}/daily`);

	it("starts with the first rule that purges, and each day queues the next", async () => {
		const notes = memory("notes", [], { owners: ["meetingType"] });
		await start([notes.definition]);
		await call("overview");
		await host.runJob(ID, "daily", { day: "2026-12-24" });
		await save("core/notes", [rule(null, { typeId: "board" })]);
		expect(scheduled()).toEqual([]);
		await save("core/notes", [rule(90)]);
		const tomorrow = Temporal.Now.plainDateISO("UTC")
			.add({ days: 1 })
			.toString();
		const job = {
			name: `${ID}/daily`,
			payload: { day: tomorrow },
			key: `daily:${tomorrow}`,
		};
		expect(scheduled()).toEqual([job]);
		await host.runJob(ID, "daily", { day: "2026-12-24" });
		expect(scheduled()).toEqual([job, job]);
		expect(host.enqueued.at(-1)).toMatchObject({ name: `${ID}/run` });
		await call("overview");
		expect(scheduled()).toHaveLength(3);
	});

	it("starts again when the plugin is enabled with rules", async () => {
		const db = await start([]);
		const enabled = (pluginId: string) =>
			host.hooks.run("plugin.enable", { pluginId } as never, { tx: {} });
		await enabled(ID);
		await host.deliverEvents();
		await db.insert(policy).values({ dataset: "core/notes", days: 90 });
		await enabled("builtin:mail");
		await host.deliverEvents();
		expect(scheduled()).toEqual([]);
		await enabled(ID);
		await host.deliverEvents();
		expect(scheduled()).toHaveLength(1);
	});

	it("runs at once when an administrator asks", async () => {
		await start([]);
		await call("runNow");
		await call("runNow", {}, { kind: "system" });
		expect(host.enqueued).toEqual([
			{
				name: `${ID}/run`,
				payload: { requestedBy: "u-admin" },
				key: "run",
			},
			{ name: `${ID}/run`, payload: {}, key: "run" },
		]);
	});
});

describe("the page's actions", () => {
	it("list the data with a purge first, and why the others have none", async () => {
		const notes = memory("notes", []);
		const foreign = memory("foreign", [], { purge: false });
		const types = memory("meeting-types", [], {
			purge: false,
			owners: ["meetingType"],
		});
		await start([foreign.definition, types.definition, notes.definition]);
		const { datasets, types: listed } = await call<{
			datasets: object[];
			types: object[];
		}>("overview");
		expect(datasets).toMatchObject([
			{ key: "core/notes", label: "notes", effect: "delete", policies: [] },
			{ key: "core/foreign", exempt: "unsupported" },
			{ key: "core/meeting-types", exempt: "configuration", byType: true },
		]);
		expect(listed).toEqual([
			{ id: "board", name: "Board" },
			{ id: "staff", name: "Staff" },
		]);
	});

	it("refuse rules that do not fit the data", async () => {
		const notes = memory("notes", []);
		const kept = memory("kept", [], { purge: false });
		const protocols = memory("protocols", [], { owners: ["meetingType"] });
		await start([notes.definition, kept.definition, protocols.definition]);
		const refused = async (dataset: string, policies: Policy[]) => {
			const answers = [
				await call("preview", { dataset, policies }),
				await save(dataset, policies),
			];
			expect(answers[0]!.refused).toBe(answers[1]!.refused);
			return answers[1]!.refused;
		};
		expect(await refused("core/kept", [rule(1)])).toBe("unknown-dataset");
		expect(await refused("x:gone/data", [rule(1)])).toBe("unknown-dataset");
		for (const policies of [
			[rule(1), rule(2)],
			[rule(1, { typeId: "board" })],
			[rule(1, { status: "draft" })],
			[rule(null)],
		]) {
			expect(await refused("core/notes", policies)).toBe("invalid-policies");
		}
		expect(await refused("core/protocols", [rule(1)])).toBe("invalid-policies");
		expect(await save("core/protocols", [])).toEqual({});
	});

	it("name a due record by its id when it goes away meanwhile", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }], {
			gone: () => true,
		});
		await start([notes.definition]);
		expect(
			await call("preview", { dataset: "core/notes", policies: [rule(90)] }),
		).toEqual({ due: 1, samples: ["a"] });
	});

	it("record a hold of a caller without an id", async () => {
		const db = await start([], {
			protocols: [
				{ id: "p-1", typeId: "board", publicText: "", internalText: "" },
			],
		});
		const input = { protocolId: "p-1", reason: "x" };
		expect(await call("setHold", input, { kind: "system" })).toEqual({});
		expect((await db.select().from(hold))[0]!.createdBy).toBeNull();
	});

	it("make one preview at a time", async () => {
		const notes = memory("notes", [{ id: "a", age: 100 }]);
		await start([notes.definition]);
		const input = { dataset: "core/notes", policies: [rule(90)] };
		const list = notes.definition.list;
		let second: Record<string, unknown> | undefined;
		notes.definition.list = async (query, context) => {
			second ??= await call("preview", input);
			return list(query, context);
		};
		expect(await call("preview", input)).toMatchObject({ due: 1 });
		expect(second).toEqual({ refused: "busy", due: 0, samples: [] });
	});

	it("page through the marks", async () => {
		const db = await start([
			memory("notes", [{ id: "r-00", age: 1 }], { title: () => "Zero" })
				.definition,
		]);
		await db.insert(mark).values(
			Array.from({ length: 60 }, (_, index) => ({
				dataset: index < 55 ? "core/notes" : "x:off/data",
				recordId: `r-${String(index).padStart(2, "0")}`,
				state: "marked" as const,
				at: Temporal.Instant.from("2026-12-01T00:00:00Z"),
			})),
		);
		type Page = {
			marks: { dataset: string; recordId: string }[];
			more: boolean;
		};
		const first = await call<Page>("marks", { state: "marked" });
		expect(first.more).toBe(true);
		expect(first.marks).toHaveLength(50);
		expect(first.marks[0]).toEqual({
			dataset: "core/notes",
			recordId: "r-00",
			title: "Zero",
			at: "2026-12-01T00:00:00Z",
			purgeAt: "2026-12-31T00:00:00Z",
		});
		const last = first.marks.at(-1)!;
		const second = await call<Page>("marks", {
			state: "marked",
			after: { dataset: last.dataset, recordId: last.recordId },
		});
		expect(second.more).toBe(false);
		expect(second.marks.map((entry) => entry.recordId)).toEqual(
			Array.from({ length: 10 }, (_, index) => `r-${50 + index}`),
		);
	});

	it("are for those who manage retention, and so is the link", async () => {
		await start([], { permits: (actor) => actor.id === "u-admin" });
		for (const { def } of host.surfaces(ID).actions) {
			expect(def.permission).toBe("builtin:retention.manage");
		}
		const [manage] = host.availabilityPredicates();
		expect(manage!.key).toBe(`${ID}/manage`);
		expect(await manage!.predicate(admin)).toBe(true);
		expect(await manage!.predicate({ kind: "user", id: "u-2" })).toBe(false);
	});
});

it("does not look at a dataset whose rules only keep", async () => {
	const notes = memory("notes", [{ id: "a", age: 100 }]);
	const db = await start([notes.definition]);
	const pages = duePages(
		{
			datasets: host.datasets,
			protocols: { get: async () => undefined },
			held: (ids) => heldOf(db, ids),
			personOf: async (id) => id,
			now: () => NOW,
		},
		host.datasets.all()[0]!,
		[rule(null, { typeId: "board" })],
	);
	expect((await pages.next()).done).toBe(true);
	expect(await db.select().from(mark).where(eq(mark.state, "marked"))).toEqual(
		[],
	);
});
