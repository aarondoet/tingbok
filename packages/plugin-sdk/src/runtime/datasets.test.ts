import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import type { PluginDb } from "../plugin/context.ts";
import type {
	DatasetDefinition,
	DatasetRecord,
	DatasetRef,
} from "../plugin/datasets.ts";
import type { PluginId } from "../plugin/id.ts";
import { AccessDenied } from "../plugin/errors.ts";
import { Temporal } from "../time/index.ts";
import { type ActorRef, createActing } from "./acting.ts";
import {
	createDatasetConsumer,
	createDatasetRunner,
	DatasetAccessError,
	DatasetContractError,
	DatasetError,
	type DatasetTransaction,
} from "./datasets.ts";
import { createRegistrations, type RegistrationDeps } from "./registrations.ts";

const PLUGIN = "example:items" as PluginId;
const KEY = `${PLUGIN}/items`;
const SYSTEM = { kind: "system" } as const;
const acting = createActing<ActorRef>(SYSTEM);
const at = (day: number) =>
	Temporal.Instant.from(`2026-12-${String(day).padStart(2, "0")}T12:00:00Z`);
const TX = { tx: true } as unknown as PluginDb;

const ref = (id: string, day = 1, person = ["p-1"]): DatasetRef => ({
	id,
	at: at(day),
	owners: { person },
});
const record = (id: string, data: unknown = { title: id }): DatasetRecord => ({
	...ref(id),
	data,
});

/** A schema whose output differs from its input, to see that the runner hands on the parsed output. */
const schema = v.object({
	title: v.pipe(
		v.string(),
		v.transform((title) => title.toUpperCase()),
	),
});

function setup(overrides: Partial<DatasetDefinition> = {}) {
	const registrations = createRegistrations({
		isActive: () => true,
	} as unknown as RegistrationDeps);
	const definition: DatasetDefinition = {
		name: "items",
		label: { key: "items" } as never,
		owners: ["person", "protocol"],
		schemaVersion: 2,
		schema,
		list: vi.fn(async () => ({ refs: [] })),
		export: vi.fn(async () => []),
		...overrides,
	};
	registrations.registrar(PLUGIN).datasets.register(definition);
	const outcomes: string[] = [];
	const transact: DatasetTransaction = async (plugin, fn) => {
		expect(plugin).toBe(PLUGIN);
		try {
			const result = await fn(TX);
			outcomes.push("commit");
			return result;
		} catch (error) {
			outcomes.push("rollback");
			throw error;
		}
	};
	return {
		definition,
		outcomes,
		runner: createDatasetRunner({
			registrations,
			transact: (plugin, fn) => acting.asSystem(() => transact(plugin, fn)),
			bind: acting.bind,
			reasons: {
				invalid: { key: "ui_dataset_record_invalid" } as never,
				duplicate: { key: "ui_dataset_record_duplicate" } as never,
			},
		}),
	};
}

describe("listing the datasets", () => {
	it("says what each dataset supports", () => {
		const bare = setup().runner;
		expect(bare.all()).toEqual([
			{
				key: KEY,
				plugin: PLUGIN,
				name: "items",
				label: { key: "items" },
				owners: ["person", "protocol"],
				schemaVersion: 2,
				importable: false,
				summarizes: false,
				discloses: false,
				bulkExport: true,
			},
		]);
		const full = setup({
			purge: { effect: "forget", run: async () => [] },
			import: async () => ({
				created: [],
				updated: [],
				unchanged: [],
				errors: [],
			}),
			summarize: () => "",
			disclose: async () => ({ data: {}, others: 0, internal: 0 }),
			bulkExport: false,
		}).runner;
		expect(full.all()[0]).toMatchObject({
			purge: "forget",
			importable: true,
			summarizes: true,
			discloses: true,
			bulkExport: false,
		});
	});

	it("refuses a dataset that is unknown or whose plugin is inactive", async () => {
		const { runner } = setup();
		await expect(
			runner.list("example:items/other", { limit: 1 }),
		).rejects.toThrow(expect.objectContaining({ code: "unknown-dataset" }));
		await expect(runner.export("other/items", [])).rejects.toBeInstanceOf(
			DatasetError,
		);
	});
});

describe("list", () => {
	it("passes the query and a transaction to the handler and answers the page without extra fields", async () => {
		const list = vi.fn(async () => ({
			refs: [{ ...ref("a", 1), extra: true } as DatasetRef],
			cursor: "next",
		}));
		const { runner, outcomes } = setup({ list });
		const query = {
			limit: 2,
			cursor: "c",
			owner: { kind: "person" as const, id: "p-1" },
			olderThan: at(2),
		};
		await expect(runner.list(KEY, query)).resolves.toEqual({
			refs: [ref("a", 1)],
			cursor: "next",
		});
		expect(list).toHaveBeenCalledWith(query, { db: TX });
		expect(outcomes).toEqual(["commit"]);
	});

	it("answers a last page without a cursor", async () => {
		const { runner } = setup({
			list: async () => ({ refs: [ref("a")] }),
		});
		await expect(runner.list(KEY, { limit: 1000 })).resolves.toEqual({
			refs: [ref("a")],
		});
	});

	it.each([
		[{ limit: 0 }, "a limit from 1 to 1000"],
		[{ limit: 1001 }, "a limit from 1 to 1000"],
		[{ limit: 1.5 }, "a limit from 1 to 1000"],
		[
			{ limit: 1, owner: { kind: "meetingType", id: "t" } },
			"no listing by meetingType",
		],
		[{ limit: 1, owner: { kind: "person", id: "" } }, "an owner id"],
		[
			{ limit: 1, olderThan: "2026-12-01T00:00:00Z" },
			"olderThan as an instant",
		],
		[{ limit: 1, cursor: 3 }, "a cursor from a previous page"],
	])("refuses the query %o before the handler runs", async (query, message) => {
		const { runner, definition } = setup();
		const refusal = runner.list(KEY, query as never);
		await expect(refusal).rejects.toThrow(message);
		await expect(refusal).rejects.toMatchObject({ code: "invalid-query" });
		expect(definition.list).not.toHaveBeenCalled();
	});

	it.each([
		[
			"more references than the limit",
			{ limit: 1 },
			{ refs: [ref("a"), ref("b")] },
		],
		["a cursor that is not a string", { limit: 1 }, { refs: [], cursor: 1 }],
		["a reference that is invalid", { limit: 1 }, { refs: [{ id: "a" }] }],
		[
			"which the owner does not own",
			{ limit: 1, owner: { kind: "person", id: "p-2" } },
			{ refs: [ref("a")] },
		],
		[
			"which the owner does not own",
			{ limit: 1, owner: { kind: "protocol", id: "r-1" } },
			{ refs: [ref("a")] },
		],
		[
			"which is not old enough",
			{ limit: 1, olderThan: at(3) },
			{ refs: [ref("a", 3)] },
		],
	])(
		"treats a page with %s as a bug in the plugin",
		async (message, query, page) => {
			const { runner } = setup({ list: async () => page as never });
			const failure = runner.list(KEY, query as never);
			await expect(failure).rejects.toThrow(message);
			await expect(failure).rejects.toBeInstanceOf(DatasetContractError);
		},
	);
});

describe("export", () => {
	it("answers the records with their data parsed by the schema", async () => {
		const exporter = vi.fn(async () => [record("a"), record("b")]);
		const { runner } = setup({ export: exporter });
		await expect(runner.export(KEY, ["a", "b", "c"])).resolves.toEqual([
			record("a", { title: "A" }),
			record("b", { title: "B" }),
		]);
		expect(exporter).toHaveBeenCalledWith(["a", "b", "c"], { db: TX });
	});

	it.each([
		["whose envelope is invalid", [{ id: "a", data: {} }]],
		["which was not asked for or came twice", [record("x")]],
		["which was not asked for or came twice", [record("a"), record("a")]],
		["whose data does not match its schema", [record("a", { title: 1 })]],
	])("treats a record %s as a bug in the plugin", async (message, records) => {
		const { runner } = setup({ export: async () => records as never });
		const failure = runner.export(KEY, ["a"]);
		await expect(failure).rejects.toThrow(message);
		await expect(failure).rejects.toBeInstanceOf(DatasetContractError);
	});
});

describe("summarize", () => {
	it("answers the dataset's summary in the given locale, or nothing without one", () => {
		const summarize = vi.fn(() => "# A");
		expect(
			setup({ summarize }).runner.summarize(KEY, record("a"), {
				locale: "de",
				timeZone: "UTC",
			}),
		).toBe("# A");
		expect(summarize).toHaveBeenCalledWith(record("a"), {
			locale: "de",
			timeZone: "UTC",
		});
		expect(
			setup().runner.summarize(KEY, record("a"), {
				locale: "en",
				timeZone: "UTC",
			}),
		).toBeUndefined();
	});
});

describe("disclose", () => {
	const options = {
		ids: ["a", "b"],
		subject: { person: ["p-1"], user: ["u-1"] },
		locale: "de",
		timeZone: "UTC",
	} as const;

	it("refuses a dataset that does not say what may be given away", async () => {
		await expect(setup().runner.disclose(KEY, options)).rejects.toMatchObject({
			code: "unsupported",
		});
	});

	it("answers the subject's records, reduced and summarized, and never another's", async () => {
		const records: DatasetRecord[] = [
			{
				...record("a"),
				owners: { person: ["p-1", "p-2"], protocol: ["r"], user: ["u-2"] },
			},
			{ ...record("b"), owners: { person: ["p-2"], protocol: ["r"] } },
			{ ...record("c"), owners: { user: ["u-1"] } },
			{ ...record("d"), owners: {} },
		];
		const disclose = vi.fn(async () => ({
			data: { title: "less" },
			others: 2,
			internal: 1,
		}));
		const { runner } = setup({
			export: async () => records,
			disclose,
			summarize: ({ data }, { locale, timeZone }) =>
				`${(data as { title: string }).title} ${locale} ${timeZone}`,
		});
		expect(
			await runner.disclose(KEY, { ...options, ids: ["a", "b", "c", "d"] }),
		).toEqual([
			{
				...record("a"),
				owners: { person: ["p-1"], protocol: ["r"], user: [] },
				data: { title: "LESS" },
				others: 2,
				internal: 1,
				summary: "LESS de UTC",
			},
			{
				...record("c"),
				owners: { user: ["u-1"] },
				data: { title: "LESS" },
				others: 2,
				internal: 1,
				summary: "LESS de UTC",
			},
		]);
		expect(disclose).toHaveBeenCalledTimes(2);
		expect(disclose).toHaveBeenCalledWith(
			expect.objectContaining({ id: "a", data: { title: "A" } }),
			{ db: TX, subject: options.subject },
		);
	});

	it("runs for whoever exports, while the records are read at system level", async () => {
		const admin = { kind: "user", id: "admin" } as const;
		const seen: Record<string, ActorRef> = {};
		const { runner } = setup({
			export: async () => {
				seen["export"] = acting.current();
				return [record("a")];
			},
			disclose: async ({ data }) => {
				seen["disclose"] = acting.current();
				return { data, others: 0, internal: 0 };
			},
		});
		await acting.run(admin, () =>
			runner.disclose(KEY, { ...options, ids: ["a"] }),
		);
		expect(seen).toEqual({ export: SYSTEM, disclose: admin });
	});

	it("has no summary without the dataset's own", async () => {
		const { runner } = setup({
			export: async () => [record("a")],
			disclose: async ({ data }) => ({
				data: data as never,
				others: 0,
				internal: 0,
			}),
		});
		const [only] = await runner.disclose(KEY, { ...options, ids: ["a"] });
		expect(only).not.toHaveProperty("summary");
	});

	it.each([
		{ data: { title: 4 }, others: 0, internal: 0 },
		{ data: { title: "a" }, others: -1, internal: 0 },
		{ data: { title: "a" }, others: 0, internal: 0.5 },
	])("treats the disclosure %j as a bug in the plugin", async (answer) => {
		const { runner } = setup({
			export: async () => [record("a")],
			disclose: async () => answer as never,
		});
		await expect(
			runner.disclose(KEY, { ...options, ids: ["a"] }),
		).rejects.toBeInstanceOf(DatasetContractError);
	});
});

describe("purge", () => {
	it("refuses a dataset without a purge", async () => {
		await expect(
			setup().runner.purge(KEY, { ids: ["a"], actor: SYSTEM }),
		).rejects.toMatchObject({ code: "unsupported" });
	});

	it("runs the purge in a transaction it commits, and answers each changed id once", async () => {
		const run = vi.fn(async () => ["a", "a"]);
		const { runner, outcomes } = setup({ purge: { effect: "delete", run } });
		await expect(
			runner.purge(KEY, { ids: ["a", "b"], actor: SYSTEM }),
		).resolves.toEqual(["a"]);
		expect(run).toHaveBeenCalledWith(["a", "b"], {
			db: TX,
			actor: SYSTEM,
			dryRun: false,
		});
		expect(outcomes).toEqual(["commit"]);
	});

	it("rolls a dry run back and answers what the real run would have changed", async () => {
		const run = vi.fn(async () => ["b"]);
		const { runner, outcomes } = setup({ purge: { effect: "delete", run } });
		await expect(
			runner.purge(KEY, { ids: ["a", "b"], actor: SYSTEM, dryRun: true }),
		).resolves.toEqual(["b"]);
		expect(run).toHaveBeenCalledWith(["a", "b"], {
			db: TX,
			actor: SYSTEM,
			dryRun: true,
		});
		expect(outcomes).toEqual(["rollback"]);
	});

	it("treats a purged id that was not asked for as a bug in the plugin", async () => {
		const { runner } = setup({
			purge: { effect: "delete", run: async () => ["x"] },
		});
		await expect(
			runner.purge(KEY, { ids: ["a"], actor: SYSTEM }),
		).rejects.toBeInstanceOf(DatasetContractError);
	});

	it("passes a failure of the handler on, after rolling back", async () => {
		const { runner, outcomes } = setup({
			purge: {
				effect: "delete",
				run: async () => {
					throw new Error("disk full");
				},
			},
		});
		await expect(
			runner.purge(KEY, { ids: ["a"], actor: SYSTEM }),
		).rejects.toThrow("disk full");
		expect(outcomes).toEqual(["rollback"]);
	});
});

describe("import", () => {
	const report = (overrides = {}) => ({
		created: [],
		updated: [],
		unchanged: [],
		errors: [],
		...overrides,
	});

	it("refuses a dataset without an import, and another schema version", async () => {
		await expect(
			setup().runner.import(KEY, {
				schemaVersion: 2,
				records: [],
				actor: SYSTEM,
			}),
		).rejects.toMatchObject({ code: "unsupported" });
		const importer = vi.fn(async () => report());
		await expect(
			setup({ import: importer }).runner.import(KEY, {
				schemaVersion: 1,
				records: [],
				actor: SYSTEM,
			}),
		).rejects.toMatchObject({ code: "schema-version" });
		expect(importer).not.toHaveBeenCalled();
	});

	it("passes the valid records with their parsed data on and reports the others", async () => {
		const importer = vi.fn(async () =>
			report({
				created: ["a"],
				updated: ["b"],
				unchanged: [],
				errors: [{ id: "c", reason: { key: "taken" } }],
			}),
		);
		const { runner, outcomes } = setup({ import: importer });
		const result = await runner.import(KEY, {
			schemaVersion: 2,
			records: [
				record("a"),
				record("b"),
				record("c"),
				record("a"),
				record("d", { title: 4 }),
				{ id: "", data: {} },
				{ id: 5 },
				null,
			] as never,
			actor: SYSTEM,
		});
		expect(importer).toHaveBeenCalledWith(
			[
				record("a", { title: "A" }),
				record("b", { title: "B" }),
				record("c", { title: "C" }),
			],
			{ db: TX, actor: SYSTEM, dryRun: false },
		);
		expect(result).toEqual({
			created: ["a"],
			updated: ["b"],
			unchanged: [],
			errors: [
				{
					id: "a",
					reason: expect.objectContaining({
						key: "ui_dataset_record_duplicate",
					}),
				},
				{
					id: "d",
					reason: expect.objectContaining({ key: "ui_dataset_record_invalid" }),
				},
				{
					id: "#5",
					reason: expect.objectContaining({ key: "ui_dataset_record_invalid" }),
				},
				{
					id: "#6",
					reason: expect.objectContaining({ key: "ui_dataset_record_invalid" }),
				},
				{
					id: "#7",
					reason: expect.objectContaining({ key: "ui_dataset_record_invalid" }),
				},
				{ id: "c", reason: { key: "taken" } },
			],
		});
		expect(outcomes).toEqual(["commit"]);
	});

	it("rolls a dry run back with the real run's report", async () => {
		const importer = vi.fn(async () => report({ created: ["a"] }));
		const { runner, outcomes } = setup({ import: importer });
		await expect(
			runner.import(KEY, {
				schemaVersion: 2,
				records: [record("a")],
				actor: SYSTEM,
				dryRun: true,
			}),
		).resolves.toEqual(report({ created: ["a"] }));
		expect(importer).toHaveBeenCalledWith(expect.anything(), {
			db: TX,
			actor: SYSTEM,
			dryRun: true,
		});
		expect(outcomes).toEqual(["rollback"]);
	});

	it("treats a report of an id that was not imported as a bug in the plugin", async () => {
		const { runner } = setup({
			import: async () => report({ unchanged: ["x"] }),
		});
		await expect(
			runner.import(KEY, {
				schemaVersion: 2,
				records: [record("a")],
				actor: SYSTEM,
			}),
		).rejects.toBeInstanceOf(DatasetContractError);
	});
});

describe("titles", () => {
	it("names records by their title, else by their id, and asks nothing for no ids", async () => {
		const exporter = vi.fn(async (ids: readonly string[]) =>
			ids.map((id) => record(id)),
		);
		const plain = setup({ export: exporter }).runner;
		expect(await plain.titles(KEY, ["a"])).toEqual(new Map([["a", "a"]]));
		expect(await plain.titles(KEY, [])).toEqual(new Map());
		expect(exporter).toHaveBeenCalledOnce();
		const titled = setup({
			export: exporter,
			title: ({ data }) => (data as { title: string }).title,
		}).runner;
		expect(await titled.titles(KEY, ["a"])).toEqual(new Map([["a", "A"]]));
	});
});

describe("a plugin's calls on every dataset", () => {
	const consumer = (access: "read" | "purge" | undefined) => {
		const purge = vi.fn(async (ids: readonly string[]) =>
			ids.filter((id) => id !== "gone"),
		);
		const { runner } = setup({
			purge: { effect: "delete", run: purge },
			list: async () => ({ refs: [ref("a")] }),
			export: async (ids) => ids.map((id) => record(id)),
			disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		});
		const purged = vi.fn(async () => {});
		return {
			purged,
			calls: createDatasetConsumer({
				plugin: "example:keeper" as PluginId,
				access,
				runner: () => runner,
				actor: acting.current,
				purged,
			}),
		};
	};

	it("refuses every call without the declared access", async () => {
		const { calls } = consumer(undefined);
		expect(() => calls.all()).toThrow(DatasetAccessError);
		for (const call of [
			calls.list(KEY, { limit: 1 }),
			calls.export(KEY, []),
			calls.titles(KEY, []),
			calls.disclose(KEY, {
				ids: ["a"],
				subject: { person: ["p-1"] },
				locale: "en",
				timeZone: "UTC",
			}),
			calls.purge(KEY, { ids: ["a"] }),
		]) {
			await expect(call).rejects.toThrow(DatasetAccessError);
		}
	});

	it("reads with the access read, and does not purge", async () => {
		const { calls, purged } = consumer("read");
		expect(calls.all()).toHaveLength(1);
		expect((await calls.list(KEY, { limit: 1 })).refs).toHaveLength(1);
		expect(await calls.export(KEY, ["a"])).toHaveLength(1);
		expect(await calls.titles(KEY, ["a"])).toHaveProperty("size", 1);
		await expect(calls.purge(KEY, { ids: ["a"] })).rejects.toThrow(
			'datasetAccess: "purge"',
		);
		expect(purged).not.toHaveBeenCalled();
	});

	it("gives a user nothing but their disclosure: the records themselves need the system level", async () => {
		const { calls, purged } = consumer("purge");
		await acting.run({ kind: "user", id: "u-1" }, async () => {
			expect(calls.all()).toHaveLength(1);
			for (const call of [
				calls.list(KEY, { limit: 1 }),
				calls.export(KEY, ["a"]),
				calls.titles(KEY, ["a"]),
				calls.purge(KEY, { ids: ["a"] }),
			]) {
				await expect(call).rejects.toThrow(AccessDenied);
			}
			await expect(
				calls.disclose(KEY, {
					ids: ["a"],
					subject: { person: ["p-1"] },
					locale: "en",
					timeZone: "UTC",
				}),
			).resolves.toHaveLength(1);
		});
		expect(purged).not.toHaveBeenCalled();
	});

	it("reports a purge that changed something, and no dry run", async () => {
		const { calls, purged } = consumer("purge");
		expect(calls.all()).toHaveLength(1);
		const ask = (ids: string[], dryRun?: boolean) =>
			calls.purge(KEY, { ids, ...(dryRun ? { dryRun } : {}) });
		expect(await ask(["a", "gone"], true)).toEqual(["a"]);
		expect(await ask(["gone"])).toEqual([]);
		expect(purged).not.toHaveBeenCalled();
		expect(await ask(["a", "b", "gone"])).toEqual(["a", "b"]);
		expect(purged).toHaveBeenCalledExactlyOnceWith({
			plugin: "example:keeper",
			dataset: KEY,
			count: 2,
			actor: SYSTEM,
		});
	});
});
