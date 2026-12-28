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
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { MotionsExports } from "./types.ts";
import { MOTION_SEQUENCE } from "./schema.ts";
import { issueId } from "./service.ts";
import en from "./messages/en.json" with { type: "json" };
import searchEn from "../search/messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);
vi.mock("../search/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(searchEn)),
);

const MOTIONS = "builtin:motions" as PluginId;

const database = await useTestDatabase();
const protocols: TestProtocol[] = [];
let host: TestHost;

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
		(contribution) => ({ pluginId: MOTIONS, contribution }),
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

/** A motion fence, as the registry reads it. */
const motion = (front: string, body = "Buy a shed") => [
	"```motion",
	"---",
	...front.split("; "),
	"---",
	body,
	"```",
	"",
];

/** Fires a core hook and delivers what follows from it, the plugins' own events included. */
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(MOTIONS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}

const compile = (made: TestProtocol) =>
	fire("protocol.compiled", { protocolId: made.id, typeId: made.typeId });

/** The motion entries of the index, by source key. */
async function motionEntries() {
	const rows = await host.admin.unsafe<
		{
			source_key: string;
			access: string;
			title: string;
			body: string;
			facets: Record<string, unknown>;
			audience_type_ids: string[];
			link_permission: string | null;
			date: string | null;
		}[]
	>(
		`SELECT source_key, access, title, body, facets, audience_type_ids, link_permission, date::text AS date FROM plugin_builtin_search.search_entry WHERE kind = 'builtin:motions/motion' ORDER BY source_key`,
	);
	return new Map(rows.map((row) => [row.source_key, row]));
}

beforeAll(async () => {
	const search = await import("../search/manifest.ts");
	const searchServer = await import("../search/server.ts");
	const motions = await import("./manifest.ts");
	const motionsServer = await import("./server.ts");
	host = await createTestHost({
		plugins: [
			{
				manifest: search.default,
				server: searchServer.default as never,
				migrations: fileURLToPath(
					new URL("../search/drizzle", import.meta.url),
				),
			},
			{
				manifest: motions.default,
				server: motionsServer.default as never,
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
	});
	/** The IDs the texts below refer to. A typed ID refers to an existing item, so each one is issued first. */
	const ISSUED_IDS = ["M-1", "M-7"];
	await issueIds({
		admin: host.admin,
		sequence: MOTION_SEQUENCE,
		ids: ISSUED_IDS,
		issue: () => host.db(MOTIONS).transaction((tx) => issueId(tx, "p-1")),
	});
});

afterAll(() => host.close());

describe("motions in the search index", () => {
	it("writes the public entry of a motion with its outcome, proposers and date", async () => {
		write(
			protocol("p-1", "2026-03-02"),
			"## Garden",
			"",
			...motion("id: M-1; proposers: [anna, Stranger]; status: accepted"),
		);
		await compile(protocols.find((made) => made.id === "p-1")!);

		const entry = (await motionEntries()).get("builtin:motions/motion:M-1");
		expect(entry).toMatchObject({
			access: "public",
			title: "M-1 Buy a shed",
			body: "Buy a shed",
			audience_type_ids: ["board"],
			link_permission: "builtin:motions.read",
			date: "2026-03-02",
			facets: {
				status: "accepted",
				category: [],
				proposers: ["anna", "Stranger"],
				tags: [],
				draft: false,
			},
		});
	});

	it("audiences the motion by every public place and dates it by the latest occurrence", async () => {
		write(
			protocol("p-2", "2026-04-06", "club"),
			"## Hall",
			"",
			...motion("id: M-1; status: declined"),
		);
		await compile(protocols.find((made) => made.id === "p-2")!);

		const entry = (await motionEntries()).get("builtin:motions/motion:M-1");
		expect(entry?.audience_type_ids.sort()).toEqual(["board", "club"]);
		expect(entry?.date).toBe("2026-04-06");
		expect(entry?.facets).toMatchObject({ status: "declined" });
	});

	it("keeps the latest occurrence's date when an older protocol is compiled after a newer one", async () => {
		write(
			protocol("p-0", "2026-01-01", "club"),
			"## Old hall",
			"",
			...motion("id: M-1; status: declined"),
		);
		await compile(protocols.find((made) => made.id === "p-0")!);

		const entry = (await motionEntries()).get("builtin:motions/motion:M-1");
		expect(entry?.date).toBe("2026-04-06");
	});

	it("keeps the entry while a place remains, and removes it when the motion is deleted", async () => {
		await fire("protocol.delete", { protocolId: "p-1" });
		expect(
			(await motionEntries()).get("builtin:motions/motion:M-1"),
		).toBeDefined();

		await fire("protocol.delete", { protocolId: "p-2" });
		expect(
			(await motionEntries()).get("builtin:motions/motion:M-1"),
		).toBeDefined();

		await fire("protocol.delete", { protocolId: "p-0" });
		expect((await motionEntries()).has("builtin:motions/motion:M-1")).toBe(
			false,
		);
	});

	it("rebuilds every motion entry in a full sync", async () => {
		write(
			protocol("p-3", "2026-05-04"),
			"## Garden",
			"",
			...motion("id: M-7; status: accepted", "Plant a tree"),
		);
		await compile(protocols.find((made) => made.id === "p-3")!);
		await host.admin.unsafe(
			`DELETE FROM plugin_builtin_search.search_entry WHERE kind = 'builtin:motions/motion'`,
		);
		await host.runJob(MOTIONS, "sync-search", {});

		const entries = await motionEntries();
		expect(entries.get("builtin:motions/motion:M-7")?.title).toBe(
			"M-7 Plant a tree",
		);
	});

	it("queues a full sync when the search plugin is enabled", async () => {
		const queued = host.enqueued.length;
		await fire("plugin.enable", { pluginId: "builtin:search" });
		expect(host.enqueued.slice(queued).map((job) => job.name)).toContain(
			"builtin:motions/sync-search",
		);
	});
});

describe("motions decided outside of a protocol", () => {
	it("are internal until the protocol that records them is published", async () => {
		const api = host.exportsOf(MOTIONS) as MotionsExports;
		const { motionId } = await api.createOutside({
			key: "r-1",
			typeId: "club",
			decidedAt: Temporal.PlainDateTime.from("2026-06-01T18:00"),
			status: "accepted",
			body: "Paint the fence",
		});
		await host.deliverEvents();
		const source = `builtin:motions/motion:${motionId}`;
		expect((await motionEntries()).get(source)).toMatchObject({
			access: "internal",
			title: `${motionId} Paint the fence`,
			audience_type_ids: ["club"],
			date: "2026-06-01",
			facets: { status: "accepted", draft: true },
		});

		const record = write(
			protocol("p-record", "2026-06-20"),
			"## Records",
			"",
			`See [[${motionId}]].`,
		);
		record.status = "draft";
		await compile(record);
		await api.recordOutside({ motionId, protocolId: record.id });
		await host.deliverEvents();
		// The draft that names it does not make its text public.
		expect((await motionEntries()).get(source)?.access).toBe("internal");

		record.status = "published";
		await fire("protocol.publish", { protocolId: record.id });
		expect((await motionEntries()).get(source)).toMatchObject({
			access: "public",
			audience_type_ids: ["board"],
			facets: { draft: false },
		});

		record.status = "draft";
		await fire("protocol.unpublish", { protocolId: record.id });
		expect((await motionEntries()).get(source)?.access).toBe("internal");
	});
});

describe("motion search edge cases", () => {
	it("writes nothing for a motion that no longer exists", async () => {
		await fire("builtin:motions/motion.changed", { motionIds: ["M-gone"] });
		const rows = await host.admin.unsafe<{ n: number }[]>(
			`SELECT count(*)::int AS n FROM plugin_builtin_search.search_entry WHERE source_key LIKE 'builtin:motions/motion:M-gone%'`,
		);
		expect(rows).toEqual([{ n: 0 }]);
	});

	it("does not queue the full sync when another plugin is enabled", async () => {
		const queued = host.enqueued.length;
		await fire("plugin.enable", { pluginId: "builtin:todos" });
		expect(host.enqueued.slice(queued).map((job) => job.name)).not.toContain(
			"builtin:motions/sync-search",
		);
	});
});
