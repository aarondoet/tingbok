/*
 * What other plugins get from `builtin:search`: searches for whoever they act for, and extractors that read the
 * text of attachments.
 */
import {
	ActionAbort,
	definePlugin,
	defineServer,
	type I18nKey,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type RecordedJob,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { toPlainText } from "../../../lib/syntax/plain-text.ts";
import { declared } from "./actions.ts";
import { SearchInputError } from "./entries.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import server from "./server.ts";
import type { SearchExports, SearchQuery, SearchResults } from "./types.ts";
import * as v from "valibot";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(en)),
);

const SEARCH = "builtin:search" as PluginId;
const FILES = "test:files" as PluginId;
const message = Object.assign(() => "x", { key: "x" }) as unknown as I18nKey;

let search: SearchExports;
let files: ServerContext;
/** The files the extractor was asked for, and what it does with the next one. */
const asked: string[] = [];
let extract = async (text: string) => text;

const attachments = [
	{
		id: "a-public",
		name: "Report.pdf",
		access: "public" as const,
		mime: "application/pdf",
		content: "The turbine needs new blades.",
	},
	{
		id: "a-internal",
		name: "Offer.pdf",
		access: "internal" as const,
		mime: "application/pdf",
		content: "The turbine costs a fortune.",
	},
	{
		id: "a-image",
		name: "Photo.png",
		access: "public" as const,
		mime: "image/png",
		content: "turbine pixels",
	},
];
const minutes: TestProtocol = {
	id: "p-1",
	slug: "p-1",
	title: "Works meeting",
	typeId: "board",
	date: "2026-03-10",
	status: "published",
	publishedAt: "2026-03-11T10:00:00Z",
	publicText: "# Works\n",
	internalText: "# Works\n\n## Money {internal}\n\nLedger marker.\n",
	attachments,
};
const settings: Record<string, unknown> = {};
const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: FILES,
					version: "1.0.0",
					apiVersion: "^0.0.0",
					title: message,
					description: message,
					dependencies: { required: { [SEARCH]: "^0.4.0" } },
				}),
				server: defineServer({
					manifest: {},
					actions: {},
					setup: (ctx) => {
						files = ctx as never;
						search = ctx.plugins.get(SEARCH) as SearchExports;
						search.registerExtractor({
							id: "pdf",
							mimeTypes: ["application/pdf"],
							extract: async ({ id, body }) => {
								asked.push(id);
								return extract(await new Response(body).text());
							},
						});
					},
				}) as never,
			},
		],
		database: databaseFromEnv(database.env),
		text: { toPlainText },
		protocols: [minutes],
		types: [
			{ id: "board", name: "Board", shortName: "BM", anonymousRead: true },
		],
		users: ["anna", "eager"].map((id) => ({
			id,
			name: id,
			email: `${id}@example.org`,
			locale: "en",
		})),
		settings: { [SEARCH]: settings },
	});
	await fire("protocol.publish", { protocolId: "p-1" });
});
afterAll(() => host.close());
beforeEach(() => {
	asked.length = 0;
	extract = async (text) => text;
});

/** Runs the jobs queued so far, and those they queue, as the queue would. */
async function drain(): Promise<void> {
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
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(SEARCH)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
	await drain();
}
const names = ({ results }: SearchResults) =>
	results.map(({ title }) => title).sort();
const asAnna = (query: SearchQuery) =>
	files.asUser("anna", () => search.query(query));
const overview = async () => {
	const answer = (await host
		.action(SEARCH, "overview")!
		.def.handler(
			{} as never,
			{ db: host.db(SEARCH), actor: { kind: "system" } } as never,
		)) as Record<string, unknown>;
	return v.parse(declared.overview.output, answer).attachments;
};

it("finds attachments by their text, each with the access of the file", async () => {
	expect(names(await asAnna({ text: "turbine" }))).toEqual([
		"Offer.pdf",
		"Report.pdf",
	]);
	const { results } = await asAnna({ text: "fortune" });
	expect(results).toEqual([
		expect.objectContaining({
			sourceKey: "builtin:search/attachment:a-internal",
			kind: "builtin:search/attachment",
			access: "internal",
			date: "2026-03-10",
			facets: {},
			snippet: expect.arrayContaining([{ text: "fortune", match: true }]),
		}),
	]);
	// Visitors never find attachments. The two-instance test has the app's rights, with a user who reads less.
	const visitor = await files.asAnonymous(() =>
		search.query({ text: "turbine" }),
	);
	expect(visitor).toMatchObject({ results: [], total: 0, counts: {} });
	expect(await overview()).toEqual({ read: 2, failed: 0 });
});

it("reads a file once, however often its protocol is indexed", async () => {
	await fire("document.indexed", { protocolId: "p-1" });
	expect(asked).toEqual([]);
});

it("does not try a file again that could not be read, until the index is rebuilt", async () => {
	extract = async () => {
		throw new Error("broken");
	};
	minutes.attachments = [
		...attachments,
		{ ...attachments[0]!, id: "a-broken", name: "Broken.pdf" },
	];
	await fire("attachment.upload", {
		protocolId: "p-1",
		attachmentId: "a-broken",
	});
	expect(asked).toEqual(["a-broken"]);
	expect(names(await asAnna({ text: "Broken" }))).toEqual(["Broken.pdf"]);
	expect(names(await asAnna({ text: "turbine" }))).not.toContain("Broken.pdf");
	expect(await overview()).toEqual({ read: 2, failed: 1 });

	await fire("document.indexed", { protocolId: "p-1" });
	expect(asked).toEqual(["a-broken"]);

	extract = async (text) => text;
	await host.runJob(SEARCH, "rebuild", {});
	await drain();
	expect(asked).toEqual(["a-broken", "a-broken"]);
	expect(names(await asAnna({ text: "turbine" }))).toContain("Broken.pdf");
});

it("forgets the text of an attachment with the attachment", async () => {
	minutes.attachments = attachments;
	await fire("attachment.delete", { attachmentId: "a-broken" });
	expect(await overview()).toEqual({ read: 2, failed: 0 });
	// A reading that ends after the file was removed leaves nothing behind either.
	await host.runJob(SEARCH, "extract", {
		protocolId: "p-1",
		attachmentId: "a-broken",
	});
	expect(await overview()).toEqual({ read: 2, failed: 0 });
	expect(asked).toEqual([]);
});

it("leaves a file alone that no extractor reads", async () => {
	await host.runJob(SEARCH, "extract", {
		protocolId: "p-1",
		attachmentId: "a-image",
	});
	expect(asked).toEqual([]);
	expect(names(await asAnna({ text: "pixels" }))).toEqual([]);
});

it("leaves out files over the limit", async () => {
	minutes.attachments = [
		...attachments,
		{
			...attachments[0]!,
			id: "a-large",
			name: "Large.pdf",
			content: "x".repeat(1024 * 1024 + 1),
		},
	];
	settings.extractMaxMegabytes = 1;
	await fire("document.indexed", { protocolId: "p-1" });
	expect(asked).toEqual([]);
	delete settings.extractMaxMegabytes;
	minutes.attachments = attachments;
	await fire("document.indexed", { protocolId: "p-1" });
});

it("indexes every protocol again when a plugin that reads files is switched on or off", async () => {
	const queued = async (point: string, pluginId: string) => {
		await host
			.db(SEARCH)
			.transaction((tx) =>
				host.hooks.run(point as never, { pluginId } as never, { tx }),
			);
		await host.deliverEvents();
		const jobs = (host.enqueued as RecordedJob[]).map(({ name }) => name);
		await drain();
		return jobs;
	};
	expect(await queued("plugin.enable", FILES)).toEqual([`${SEARCH}/protocols`]);
	expect(await queued("plugin.disable", FILES)).toEqual([
		`${SEARCH}/protocols`,
	]);
	expect(await queued("plugin.enable", "test:other")).toEqual([]);
	expect(await queued("plugin.disable", "test:other")).toEqual([]);
});

it("answers a plugin with filters and pages, for the system without a limit", async () => {
	await files.asSystem(async () => {
		await search.registerSourceKind({
			id: "test:files/folder",
			label: message,
			icon: "archive",
			facets: [
				{ key: "tags", label: message, type: "tags" },
				{ key: "due", label: message, type: "date" },
			],
		});
		for (const [id, tag, due] of [
			["1", "red", "2026-01-01"],
			["2", "blue, green", "2026-06-01"],
		] as const) {
			await search.upsertEntry({
				sourceKey: `test:files/folder:${id}`,
				kind: "test:files/folder",
				access: "public",
				audience: { typeIds: ["board"] },
				title: `Folder ${id}`,
				body: "",
				url: `/x/test/files/${id}`,
				date: Temporal.PlainDate.from(due),
				facets: { tags: [tag], due: Temporal.PlainDate.from(due) },
			});
		}
		const kinds = ["test:files/folder"];
		const tagged = await search.query({
			kinds,
			facets: { tags: ["blue, green"] },
		});
		expect(tagged).toMatchObject({ total: 1, page: 1, pages: 1 });
		expect(tagged.results[0]!.facets).toEqual({
			tags: ["blue, green"],
			due: "2026-06-01",
		});
		expect(
			names(await search.query({ kinds, facets: { due: ["2026-02-01", ""] } })),
		).toEqual(["Folder 2"]);
		expect(
			names(await search.query({ kinds, facets: { tags: [""] } })),
		).toEqual(["Folder 1", "Folder 2"]);
		expect(
			names(
				await search.query({
					typeIds: ["board"],
					from: Temporal.PlainDate.from("2025-12-31"),
					to: Temporal.PlainDate.from("2026-01-31"),
				}),
			),
		).toEqual(["Folder 1"]);
		expect((await search.query({ kinds, page: 2 })).results).toEqual([]);
		await expect(
			search.query({ kinds, facets: { colour: ["red"] } }),
		).rejects.toBeInstanceOf(SearchInputError);
		await expect(
			search.query({ text: "x", facets: { tags: ["red"] } }),
		).rejects.toThrow("needs exactly one kind");
		await expect(search.query({})).rejects.toBeInstanceOf(ActionAbort);

		settings.userRateLimitPerMinute = 1;
		await search.query({ text: "folder" });
		await search.query({ text: "folder" });
	});
	const eager = () =>
		files.asUser("eager", () => search.query({ text: "folder" }));
	await eager();
	await expect(eager()).rejects.toBeInstanceOf(ActionAbort);
	delete settings.userRateLimitPerMinute;
});

it("counts the searches of a visitor by address, and refuses them while anonymous search is off", async () => {
	settings.anonymousRateLimitPerMinute = 1;
	const visit = (clientAddress: string) =>
		files.asAnonymous(() => search.query({ text: "works", clientAddress }));
	expect(names(await visit("192.0.2.1"))).toEqual(["Works meeting"]);
	expect(names(await visit("192.0.2.2"))).toEqual(["Works meeting"]);
	await expect(visit("192.0.2.1")).rejects.toBeInstanceOf(ActionAbort);
	settings.anonymousSearch = false;
	await expect(visit("192.0.2.3")).rejects.toBeInstanceOf(ActionAbort);
	delete settings.anonymousSearch;
	delete settings.anonymousRateLimitPerMinute;
});
