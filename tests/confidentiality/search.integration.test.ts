/*
 * The search index is a read path of the confidentiality suite. A protocol's internal parts are indexed as
 * internal entries only: an anonymous visitor finds none of the markers, not in a result, a count or the
 * counts of a listing, while a reader of the internal text finds them. The public text is found.
 */
import { sampleMessages } from "../helpers/plugin-samples.ts";
import en from "../../src/plugins/builtin/search/messages/en.json" with { type: "json" };
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type RecordedJob,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { declared } from "../../src/plugins/builtin/search/actions.ts";
import manifest from "../../src/plugins/builtin/search/manifest.ts";
import server from "../../src/plugins/builtin/search/server.ts";
import { toPlainText } from "../../src/lib/syntax/plain-text.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/search/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(en)),
);

const SEARCH = "builtin:search" as PluginId;
const ANONYMOUS = { kind: "anonymous" } as const;
const READER = { kind: "user", id: "u-bo" } as const;
const database = await useTestDatabase();

const protocols: TestProtocol[] = [
	{
		id: "p-conf",
		slug: "p-conf",
		title: "Board session",
		typeId: "board",
		date: "2026-06-01",
		status: "published",
		publishedAt: "2026-06-02T10:00:00Z",
		draftedAt: "2026-05-30T10:00:00Z",
		publicText: `# Board\n\n${PUBLIC_MARKER} is said openly.\n`,
		internalText: SOURCE_FIXTURE,
	},
];

let host: TestHost;

/** Runs the search plugin's queued jobs, as the queue would. */
async function drainJobs(): Promise<void> {
	const queue = host.enqueued as RecordedJob[];
	while (queue.length > 0) {
		for (const job of queue.splice(0)) {
			const slash = job.name.indexOf("/");
			await host.runJob(
				job.name.slice(0, slash) as PluginId,
				job.name.slice(slash + 1),
				job.payload,
			);
		}
	}
}

/** Runs the query action as the given actor and returns its answer. */
async function query(
	q: string,
	actor: { kind: string; id?: string },
	extra: Record<string, string> = {},
) {
	const action = host.action(SEARCH, "query")!;
	return (await host.db(SEARCH).transaction(async (tx) =>
		action.def.handler(
			v.parse(declared.query.input, { q, ...extra }) as never,
			{
				db: tx,
				actor: actor as never,
			},
		),
	)) as { rows: unknown[]; total: number; counts: Record<string, number> };
}

beforeAll(async () => {
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL("../../src/plugins/builtin/search/drizzle", import.meta.url),
				),
			},
		],
		database: databaseFromEnv(database.env),
		text: { toPlainText },
		protocols,
		types: [{ id: "board", name: "Board", anonymousRead: true }],
		users: [{ id: "u-bo", name: "Bo", email: "bo@example.org", locale: "en" }],
	});
	await host
		.db(SEARCH)
		.transaction((tx) =>
			host.hooks.run(
				"protocol.publish" as never,
				{ protocolId: "p-conf" },
				{ tx },
			),
		);
	await host.deliverEvents();
	await drainJobs();
});
afterAll(() => host.close());

describe("search is a read path of the confidentiality suite", () => {
	it("finds the public text for an anonymous visitor", async () => {
		const answer = await query(PUBLIC_MARKER, ANONYMOUS);
		expect(answer.total).toBe(1);
		expect(answer.rows).toHaveLength(1);
	});

	it("never finds an internal marker for an anonymous visitor, in results or counts", async () => {
		for (const marker of ALL_INTERNAL_MARKERS) {
			const answer = await query(marker, ANONYMOUS);
			expect(answer.total, marker).toBe(0);
		}
		const listing = await query("", ANONYMOUS, {
			kind: "builtin:search/protocol",
		});
		expect(JSON.stringify(listing)).not.toContain("MARKER-internal");
		expect(listing.counts).toEqual({ "builtin:search/protocol": 1 });
	});

	it("finds the internal markers for a reader of the internal text", async () => {
		for (const marker of ALL_INTERNAL_MARKERS) {
			const answer = await query(marker, READER);
			expect(answer.total, marker).toBeGreaterThan(0);
		}
	});
});
