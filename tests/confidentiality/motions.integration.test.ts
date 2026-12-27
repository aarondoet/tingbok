/*
 * The read paths of the motions plugin: the list, a motion's page, a block's card, the lint and the decision
 * sheets. A motion is always public, but an internal part may hold a reference to it or, wrongly, a motion:
 * a reader without internal access never sees a marker of an internal scope on any path.
 */
import {
	type PluginId,
	syntaxContributions,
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
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { agendaOf } from "#lib/syntax/agenda.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import en from "../../src/plugins/builtin/motions/messages/en.json" with { type: "json" };
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { issueIds } from "../helpers/issued-ids.ts";
import { MOTION_SEQUENCE } from "../../src/plugins/builtin/motions/schema.ts";
import { issueId } from "../../src/plugins/builtin/motions/service.ts";
import type { MotionsExports } from "../../src/plugins/builtin/motions/types.ts";
import { INTERNAL_MARKERS, PUBLIC_MARKER } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/motions/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const MOTIONS = "builtin:motions" as PluginId;
/** A signed-in reader of the meeting type without internal read (the testkit grants that to `system` only). */
const READER = { kind: "user", id: "u-reader" } as const;
const SYSTEM = { kind: "system" } as const;

const block = (id: string, body: string) => [
	"```motion",
	"---",
	`id: ${id}`,
	"---",
	body,
	"```",
];

const SOURCE = [
	"## Welcome",
	"",
	...block("M-1", PUBLIC_MARKER),
	"",
	'## Salary review {internal title="Personnel matter"}',
	"",
	`${INTERNAL_MARKERS.heading} about [[M-1]].`,
	"",
	...block("M-2", INTERNAL_MARKERS.fence),
].join("\n");

const database = await useTestDatabase();
const protocols: TestProtocol[] = [];
let host: TestHost;

const call = async (
	name: string,
	input: Record<string, unknown>,
	actor: typeof READER | typeof SYSTEM = READER,
): Promise<string> => {
	const action = host.action(MOTIONS, name)!;
	const answer = await host
		.db(MOTIONS)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: actor as never }),
		);
	return JSON.stringify(answer);
};

/** Every marker of an internal scope that `text` shows. */
const leaked = (text: string): string[] =>
	Object.values(INTERNAL_MARKERS).filter((marker) => text.includes(marker));

beforeAll(async () => {
	const manifest = (
		await import("../../src/plugins/builtin/motions/manifest.ts")
	).default;
	const server = (await import("../../src/plugins/builtin/motions/server.ts"))
		.default;
	const registry = createSyntaxRegistry(
		syntaxContributions(manifest).map((contribution) => ({
			pluginId: MOTIONS,
			contribution,
		})),
	);
	const tree = parse(SOURCE, registry.parseOptions);
	protocols.push({
		id: "p-1",
		slug: "p-1",
		title: "p-1",
		typeId: "board",
		date: "2026-03-02",
		status: "published",
		publicText: "",
		internalText: SOURCE,
		tree: indexableTree(tree, registry) as SyntaxRoot,
		agenda: agendaOf(tree).map(({ position, anchor, title, internal }) => ({
			position,
			anchor,
			title,
			internal,
		})),
	});
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL("../../src/plugins/builtin/motions/drizzle", import.meta.url),
				),
			},
		],
		database: databaseFromEnv(database.env),
		protocols,
		types: [
			{ id: "board", name: "Board", shortName: "BM", anonymousRead: true },
		],
	});
	// The fixture's typed IDs refer to items the plugin has issued; the compile gives them out in a real protocol.
	await issueIds({
		admin: host.admin,
		sequence: MOTION_SEQUENCE,
		ids: ["M-1", "M-2"],
		issue: () => host.db(MOTIONS).transaction((tx) => issueId(tx, "p-1")),
	});
	await host
		.db(MOTIONS)
		.transaction((tx) =>
			host.hooks.run(
				"protocol.compiled" as never,
				{ protocolId: "p-1", typeId: "board" } as never,
				{ tx },
			),
		);
	await host.deliverEvents();
});
afterAll(() => host.close());

describe("motions keep internal text from a reader without internal access", () => {
	it("projects the fixture, so the test can tell a leak from an empty answer", async () => {
		expect(await call("list", {})).toContain(PUBLIC_MARKER);
		// The reference in the internal part is there for a reader of internal parts only.
		expect(await call("get", { id: "M-1" }, SYSTEM)).toContain(
			'"internal":true',
		);
		expect(await call("get", { id: "M-1" })).not.toContain('"internal":true');
	});

	it.each([
		["list", {}],
		["get", { id: "M-1" }],
		["get", { id: "M-2" }],
		["card", { protocolId: "p-1", attributes: { id: "M-1" } }],
	])("%s %o", async (name, input) => {
		expect(leaked(await call(name, input))).toEqual([]);
	});

	it("keeps no motion of an internal part, not even for those who may read it", async () => {
		expect(await call("get", { id: "M-2" }, SYSTEM)).toBe(
			'{"people":false,"places":[]}',
		);
	});

	it("gives another plugin no internal text for a reader", async () => {
		const motions = host.exportsOf(MOTIONS) as MotionsExports;
		await host.as(READER, async () => {
			const all = await motions.list();
			expect(all.map(({ id }) => id)).toEqual(["M-1"]);
			expect(leaked(JSON.stringify(all))).toEqual([]);
			await expect(motions.get("M-2")).resolves.toBeUndefined();
		});
	});

	it("gives the lint no internal text", async () => {
		const found = await host.hooks.run(
			"lint.occurrences" as never,
			{ protocolId: "p-1", actor: READER } as never,
		);
		expect(JSON.stringify(found)).toContain("M-1");
		expect(leaked(JSON.stringify(found))).toEqual([]);
	});

	it("shows no internal text in a motion's view, to a signed-in reader or on the public page", async () => {
		for (const { load } of host.surfaces(MOTIONS).views) {
			for (const reader of [READER, { kind: "anonymous" } as const]) {
				const shown = await load(
					{
						protocolId: "p-1",
						version: "public",
						blocks: ["M-1", "M-2"].map((id) => ({
							attributes: { id },
							body: "",
						})),
					},
					reader,
				);
				expect(shown).toMatchObject([{ id: "M-1" }, { id: "M-2" }]);
				expect(leaked(JSON.stringify(shown))).toEqual([]);
			}
		}
	});

	it("stores no sheet with internal text", async () => {
		const found = await host.hooks.run(
			"export.publish.extra" as never,
			{ protocolId: "p-1", typeId: "board" } as never,
		);
		expect(leaked(JSON.stringify(found))).toEqual([]);
	});
});
