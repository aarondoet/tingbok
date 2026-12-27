import {
	syntaxContributions,
	type PluginId,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../../lib/server/indexer/project.ts";
import { agendaOf } from "../../../lib/syntax/agenda.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { toPlainText } from "../../../lib/syntax/plain-text.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { issueIds } from "../../../../tests/helpers/issued-ids.ts";
import { TODO_SEQUENCE } from "./schema.ts";
import { issueId } from "./service.ts";
import en from "./messages/en.json" with { type: "json" };
import searchEn from "../search/messages/en.json" with { type: "json" };
import peopleEn from "../people/messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);
vi.mock("../search/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(searchEn)),
);
vi.mock("../people/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(peopleEn)),
);

const TODOS = "builtin:todos" as PluginId;

const database = await useTestDatabase();
const protocols: TestProtocol[] = [];
let host: TestHost;

/** A fake protocol whose tree and agenda are those of its text. */
function protocol(id: string, date: string, typeId = "board"): TestProtocol {
	const made: TestProtocol = {
		id,
		slug: id,
		title: `Meeting ${id}`,
		typeId,
		date,
		status: "published",
		draftedAt: `${date}T13:00:00Z`,
		publicText: "",
		internalText: "",
	};
	protocols.push(made);
	return made;
}

const registry = createSyntaxRegistry(
	syntaxContributions((await import("./manifest.ts")).default).map(
		(contribution) => ({ pluginId: TODOS, contribution }),
	),
);

/** Sets the text of a protocol and derives its tree and agenda from it, as the compile does. */
function write(made: TestProtocol, ...lines: string[]): TestProtocol {
	const source = lines.join("\n");
	const tree = parse(source, registry.parseOptions);
	made.tree = indexableTree(tree, registry) as SyntaxRoot;
	made.agenda = agendaOf(tree).map(({ position, anchor, title, internal }) => ({
		position,
		anchor,
		title,
		internal,
	}));
	made.internalText = source;
	return made;
}

/** Fires a core hook and delivers what follows from it, the plugins' own events included. */
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(TODOS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}

const compile = (made: TestProtocol) =>
	fire("protocol.compiled", { protocolId: made.id, typeId: made.typeId });

/** The entries of the todos in the index, by source key and access. */
async function todoEntries() {
	const rows = await host.admin.unsafe<
		{
			source_key: string;
			access: string;
			title: string;
			body: string;
			facets: Record<string, unknown>;
			audience_type_ids: string[];
			link_permission: string | null;
		}[]
	>(
		`SELECT source_key, access, title, body, facets, audience_type_ids, link_permission FROM plugin_builtin_search.search_entry WHERE kind = 'builtin:todos/todo' ORDER BY source_key, access`,
	);
	return rows.map((row) => ({
		key: `${row.source_key.slice("builtin:todos/todo:".length)}/${row.access}`,
		...row,
	}));
}

beforeAll(async () => {
	const people = await import("../people/manifest.ts");
	const peopleServer = await import("../people/server.ts");
	const search = await import("../search/manifest.ts");
	const searchServer = await import("../search/server.ts");
	const todos = await import("./manifest.ts");
	const todosServer = await import("./server.ts");
	host = await createTestHost({
		plugins: [
			{
				manifest: people.default,
				server: peopleServer.default as never,
				migrations: fileURLToPath(
					new URL("../people/drizzle", import.meta.url),
				),
			},
			{
				manifest: search.default,
				server: searchServer.default as never,
				migrations: fileURLToPath(
					new URL("../search/drizzle", import.meta.url),
				),
			},
			{
				manifest: todos.default,
				server: todosServer.default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		text: { toPlainText },
		protocols,
		types: [
			{ id: "board", name: "Board", shortName: "BM", anonymousRead: true },
			{ id: "club", name: "Club", shortName: "CL" },
		],
		users: [
			{
				id: "u-anna",
				name: "Anna",
				email: "anna@example.org",
				locale: "en",
				username: "anna",
			},
		],
	});
	/** The IDs the texts below refer to. A typed ID refers to an existing item, so each one is issued first. */
	const ISSUED_IDS = ["T-1", "T-3", "T-5", "T-7"];
	await issueIds({
		admin: host.admin,
		sequence: TODO_SEQUENCE,
		ids: ISSUED_IDS,
		issue: () => host.db(TODOS).transaction((tx) => issueId(tx, "p-1")),
	});
});

afterAll(() => host.close());

describe("todos in the search index", () => {
	it("writes a public entry for a todo in a public agenda item, with its status, tags and due date", async () => {
		write(
			protocol("p-1", "2099-03-01"),
			"## Hall",
			"",
			"- [ ] Get a quote {#T-1 due=2099-03-20 tags=finance}",
		);
		await compile(protocols.find((made) => made.id === "p-1")!);

		const [entry] = (await todoEntries()).filter(
			(row) => row.key === "T-1/public",
		);
		expect(entry).toMatchObject({
			title: "T-1 Get a quote",
			body: "Get a quote",
			audience_type_ids: ["board"],
			link_permission: null,
			facets: {
				status: "open",
				tags: ["finance"],
				due: "2099-03-20",
				draft: false,
			},
		});
	});

	it("writes only an internal entry for a todo that occurs only in an internal part", async () => {
		write(
			protocols.find((made) => made.id === "p-1")!,
			"## Hall",
			"",
			"- [ ] Get a quote {#T-1 due=2099-03-20 tags=finance}",
			"",
			"## Salaries {internal}",
			"",
			"- [ ] SECRETRAISE {#T-3 assignees=anna}",
		);
		await compile(protocols.find((made) => made.id === "p-1")!);

		const keys = (await todoEntries()).map((row) => row.key);
		expect(keys).toContain("T-3/internal");
		expect(keys).not.toContain("T-3/public");
		const [internal] = (await todoEntries()).filter(
			(row) => row.key === "T-3/internal",
		);
		expect(internal).toMatchObject({
			title: "T-3 SECRETRAISE",
			link_permission: "builtin:todos.read",
		});
	});

	it("never gives a public entry the text or status of an internal occurrence", async () => {
		write(
			protocol("p-2", "2099-04-01", "club"),
			"## Hall",
			"",
			"See [[T-5]].",
			"",
			"## Salaries {internal}",
			"",
			"- [x] SECRETCOST {#T-5 due=2099-05-01}",
		);
		write(
			protocol("p-3", "2099-02-01"),
			"## Hall",
			"",
			"- [ ] Shared task {#T-5}",
		);
		await compile(protocols.find((made) => made.id === "p-3")!);
		await compile(protocols.find((made) => made.id === "p-2")!);

		const entries = await todoEntries();
		const publicEntry = entries.find((row) => row.key === "T-5/public");
		expect(publicEntry).toBeDefined();
		expect(JSON.stringify(publicEntry)).not.toContain("SECRETCOST");
		expect(publicEntry?.facets).toEqual({ draft: false });
		expect(entries.find((row) => row.key === "T-5/internal")?.title).toContain(
			"SECRETCOST",
		);
	});

	it("never gives a public entry what a later public occurrence inherits from an internal one", async () => {
		write(
			protocol("p-4", "2099-05-01"),
			"## Salaries {internal}",
			"",
			"- [ ] SECRETBODY {#T-7 assignees=anna due=2099-06-01 tags=secrettag}",
		);
		write(
			protocol("p-5", "2099-05-08"),
			"## Hall",
			"",
			"- [/] {#T-7 tags=open}",
		);
		await compile(protocols.find((made) => made.id === "p-4")!);
		await compile(protocols.find((made) => made.id === "p-5")!);

		const entries = await todoEntries();
		const publicEntry = entries.find((row) => row.key === "T-7/public");
		expect(JSON.stringify(publicEntry)).not.toMatch(/SECRETBODY|secrettag/);
		expect(publicEntry).toMatchObject({
			title: "T-7",
			body: "",
			facets: { status: "in-progress", tags: ["open"], draft: false },
		});
		expect(publicEntry?.facets).not.toHaveProperty("due");
		expect(entries.find((row) => row.key === "T-7/internal")?.title).toContain(
			"SECRETBODY",
		);
	});

	it("removes the entries of a todo whose protocol is deleted", async () => {
		await fire("protocol.delete", { protocolId: "p-1" });
		const keys = (await todoEntries()).map((row) => row.key);
		expect(keys).not.toContain("T-1/public");
		expect(keys).not.toContain("T-3/internal");
	});

	it("rebuilds every todo entry in a full sync and removes the ones of todos that are gone", async () => {
		await host.admin.unsafe(
			`DELETE FROM plugin_builtin_search.search_entry WHERE kind = 'builtin:todos/todo'`,
		);
		await host.runJob(TODOS, "sync-search", {});
		const keys = (await todoEntries()).map((row) => row.key);
		expect(keys).toContain("T-5/public");
		expect(keys).toContain("T-5/internal");
		expect(keys).not.toContain("T-1/public");
	});

	it("queues a full sync when the search plugin is enabled", async () => {
		const queued = host.enqueued.length;
		await fire("plugin.enable", { pluginId: "builtin:search" });
		expect(host.enqueued.slice(queued).map((job) => job.name)).toContain(
			"builtin:todos/sync-search",
		);
	});
});

describe("todo search edge cases", () => {
	it("removes nothing and writes nothing for a todo that no longer exists", async () => {
		await fire("builtin:todos/todo.changed", { todoIds: ["T-gone"] });
		const rows = await host.admin.unsafe<{ n: number }[]>(
			`SELECT count(*)::int AS n FROM plugin_builtin_search.search_entry WHERE source_key LIKE 'builtin:todos/todo:T-gone%'`,
		);
		expect(rows).toEqual([{ n: 0 }]);
	});
});
