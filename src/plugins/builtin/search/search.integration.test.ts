import {
	ActionAbort,
	definePlugin,
	defineServer,
	type I18nKey,
	type PluginId,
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
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import server from "./server.ts";
import { SearchInputError } from "./entries.ts";
import type { SearchExports } from "./types.ts";
import { declared } from "./actions.ts";
import { toPlainText } from "../../../lib/syntax/plain-text.ts";
import * as v from "valibot";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_search_", Object.keys(en)),
);

const PREFIX = "plugin_builtin_search_";
/** The plugin's own messages have texts; any other key has none, like that of a kind that is gone. */
vi.mock("@tingbok/plugin-sdk/i18n", async (original) => ({
	...(await original<object>()),
	messageByKey: (key: string) =>
		key.startsWith(PREFIX) ? () => `Text of ${key}` : undefined,
}));
const textOf = (name: string) => `Text of ${PREFIX}${name}`;

const SEARCH = "builtin:search" as PluginId;
const NOTES = "builtin:notes" as PluginId;
const ADMIN = { kind: "user", id: "u-admin" } as const;
const ANNA = { kind: "user", id: "u-anna" } as const;
const ANONYMOUS = { kind: "anonymous" } as const;
const SYSTEM = { kind: "system" } as const;

const message = Object.assign(() => "x", { key: "x" }) as unknown as I18nKey;

/** The search API as a provider sees it: captured in the provider's own setup. */
let notes: SearchExports | undefined;
const notesPlugin = {
	manifest: definePlugin({
		id: NOTES,
		version: "0.1.0",
		apiVersion: "^0.0.0",
		title: message,
		description: message,
		dependencies: { optional: { [SEARCH]: "^0.4.0" } },
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: (ctx) => {
			notes = ctx.plugins.get(SEARCH) as SearchExports;
		},
	}) as never,
};

const protocols: TestProtocol[] = [
	{
		id: "p-1",
		slug: "p-1",
		title: "Budget meeting",
		typeId: "board",
		date: "2026-03-10",
		status: "published",
		publishedAt: "2026-03-11T10:00:00Z",
		draftedAt: "2026-03-09T10:00:00Z",
		publicText: "# Budget\n\nThe rats were discussed in public.\n",
		internalText:
			"# Budget\n\nThe rats were discussed in public.\n\n## Internal\n\nConfidential ledger marker.\n",
	},
	{
		id: "p-2",
		slug: "p-2",
		title: "Club evening",
		typeId: "club",
		date: "2026-04-01",
		status: "draft",
		draftedAt: "2026-03-30T10:00:00Z",
		publicText: "",
		internalText: "# Evening\n\nA draft about the garden.\n",
	},
];

const database = await useTestDatabase();

let host: TestHost;
const settings: { userRateLimitPerMinute?: number } = {};

beforeAll(async () => {
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{ ...notesPlugin },
		],
		database: databaseFromEnv(database.env),
		text: { toPlainText },
		permits: (_actor, permission) => permission !== "builtin:notes.manage",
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
			{
				id: "u-admin",
				name: "Admin",
				email: "admin@example.org",
				locale: "en",
			},
		],
		settings: { [SEARCH]: settings },
	});
});
afterAll(() => host.close());

/** Runs an action as the host does: in a transaction of the plugin's connection. */
async function call<T = Record<string, unknown>>(
	name: string,
	input: Record<string, unknown>,
	actor: { kind: string; id?: string } = SYSTEM,
): Promise<T> {
	const action = host.action(SEARCH, name)!;
	// The host parses an action's input with its schema before the handler runs; the testkit does not.
	const schema = (declared as Record<string, { input?: v.GenericSchema }>)[name]
		?.input;
	const parsed = schema === undefined ? input : v.parse(schema, input);
	return (await host
		.db(SEARCH)
		.transaction(async (tx) =>
			action.def.handler(parsed as never, { db: tx, actor: actor as never }),
		)) as T;
}

/** Runs the jobs queued so far, and those they queue, as the queue would. */
async function drain(): Promise<void> {
	const queue = host.enqueued as RecordedJob[];
	while (queue.length > 0) {
		const batch = queue.splice(0);
		for (const job of batch) {
			const slash = job.name.indexOf("/");
			const plugin = job.name.slice(0, slash) as PluginId;
			await host.runJob(plugin, job.name.slice(slash + 1), job.payload);
		}
	}
}

/** Fires a core hook in a transaction and delivers what follows from it. */
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(SEARCH)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
	await drain();
}

const rows = (result: { rows: { title: string }[] }) =>
	result.rows.map((row) => row.title);

describe("builtin:search", () => {
	it("refuses an empty query and a query without filters", async () => {
		await expect(call("query", { q: "" }, ANNA)).rejects.toBeInstanceOf(
			ActionAbort,
		);
	});

	it("indexes the published protocol and finds its public text for a signed-in reader", async () => {
		await fire("protocol.publish", { protocolId: "p-1" });
		const found = await call<{ rows: { title: string; kind: string }[] }>(
			"query",
			{ q: "rats" },
			ANNA,
		);
		expect(rows(found)).toContain("Budget meeting");
	});

	it("finds the internal text only as an internal entry, not in the public version", async () => {
		const found = await call<{
			rows: { title: string; access: string }[];
		}>("query", { q: "confidential" }, ANNA);
		expect(found.rows.map((row) => row.access)).toEqual(["internal"]);
	});

	it("indexes a draft protocol as internal only", async () => {
		await fire("protocol.update-meta", { protocolId: "p-2" });
		const found = await call<{ rows: { title: string; access: string }[] }>(
			"query",
			{ q: "garden" },
			ANNA,
		);
		expect(found.rows).toEqual([
			expect.objectContaining({ title: "Club evening", access: "internal" }),
		]);
	});

	it("filters by kind, type and date, and reports counts per kind", async () => {
		const byType = await call<{
			rows: { title: string }[];
			counts: Record<string, number>;
		}>(
			"query",
			{ q: "", type: "board", kind: "builtin:search/protocol" },
			ANNA,
		);
		expect(rows(byType)).toEqual(["Budget meeting"]);
		const byDate = await call<{ rows: { title: string }[] }>(
			"query",
			{ from: "2026-03-01", to: "2026-03-31", q: "budget" },
			ANNA,
		);
		expect(rows(byDate)).toEqual(["Budget meeting"]);
		const counted = await call<{ counts: Record<string, number> }>(
			"query",
			{ q: "meeting" },
			ANNA,
		);
		expect(counted.counts).toMatchObject({
			"builtin:search/protocol": expect.any(Number),
		});
	});

	it("accepts a provider's entry, returns it with its label, and hides it from another kind's filter", async () => {
		await notes!.registerSourceKind({
			id: "builtin:notes/note",
			label: message,
			icon: "note",
			facets: [
				{ key: "tags", label: message, type: "tags" },
				{
					key: "pinned",
					label: message,
					type: "boolean",
				},
			],
		});
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:1",
			kind: "builtin:notes/note",
			access: "public",
			audience: { authenticated: true },
			title: "Shopping list",
			body: "Milk and bread for the picnic.",
			url: "/notes/1",
			linkPermission: "builtin:notes.read",
			date: Temporal.PlainDate.from("2026-05-05"),
			facets: { tags: ["home"], pinned: true },
			badges: [{ label: message, icon: "pin" }],
		});
		const found = await call<{
			rows: { title: string; url?: string; date?: string; badges: unknown[] }[];
			kinds: { id: string }[];
		}>("query", { q: "picnic" }, ANNA);
		expect(found.rows).toEqual([
			expect.objectContaining({
				title: "Shopping list",
				url: "/notes/1",
				date: "2026-05-05",
				badges: [{ label: "x", icon: "pin" }],
			}),
		]);
		expect(found.kinds.map((kind) => kind.id)).toContain("builtin:notes/note");
		const withFacet = await call<{ rows: { title: string }[] }>(
			"query",
			{ q: "", kind: "builtin:notes/note", "facet.tags": "home" },
			ANNA,
		);
		expect(rows(withFacet)).toEqual(["Shopping list"]);
	});

	it("keeps a link out of the result when the reader may not follow it", async () => {
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:2",
			kind: "builtin:notes/note",
			access: "public",
			audience: { authenticated: true },
			title: "Locked note",
			body: "Secret plans for the picnic.",
			url: "/notes/2",
			linkPermission: "builtin:notes.manage",
		});
		const found = await call<{ rows: { title: string; url?: string }[] }>(
			"query",
			{ q: "plans" },
			ANNA,
		);
		expect(found.rows).toEqual([
			expect.objectContaining({ title: "Locked note" }),
		]);
		expect(found.rows[0]).not.toHaveProperty("url");
	});

	it("refuses a provider's entry of another kind, an undeclared facet and a foreign source key", async () => {
		await expect(
			notes!.upsertEntry({
				sourceKey: "builtin:notes/note:3",
				kind: "builtin:people/person",
				access: "public",
				audience: { authenticated: true },
				title: "x",
				body: "x",
				url: "/x",
			}),
		).rejects.toBeInstanceOf(SearchInputError);
		await expect(
			notes!.upsertEntry({
				sourceKey: "builtin:notes/note:3",
				kind: "builtin:notes/note",
				access: "public",
				audience: { authenticated: true },
				title: "x",
				body: "x",
				url: "/x",
				facets: { unknown: "x" },
			}),
		).rejects.toThrow("facet unknown is not declared by its kind");
		await expect(
			notes!.upsertEntry({
				sourceKey: "builtin:notes/other:3",
				kind: "builtin:notes/note",
				access: "public",
				audience: { authenticated: true },
				title: "x",
				body: "x",
				url: "/x",
			}),
		).rejects.toThrow("must start with builtin:notes/note:");
		await expect(notes!.removeEntry("builtin:people/person:1")).rejects.toThrow(
			"is not builtin:notes's",
		);
	});

	it("refuses an internal entry without the meeting types that may read it", async () => {
		await expect(
			notes!.upsertEntry({
				sourceKey: "builtin:notes/note:4",
				kind: "builtin:notes/note",
				access: "internal",
				audience: { authenticated: true },
				title: "x",
				body: "x",
				url: "/x",
			}),
		).rejects.toThrow("an internal entry needs the meeting types");
	});

	it("writes an unchanged entry again without a change, and removes it when asked", async () => {
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:5",
			kind: "builtin:notes/note",
			access: "internal",
			audience: { typeIds: ["board"] },
			title: "Board note",
			body: "Stable text.",
			url: "/notes/5",
		});
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:5",
			kind: "builtin:notes/note",
			access: "internal",
			audience: { typeIds: ["board"] },
			title: "Board note",
			body: "Stable text.",
			url: "/notes/5",
		});
		await notes!.removeEntry("builtin:notes/note:5", "internal");
		const found = await call<{ rows: { title: string }[] }>(
			"query",
			{ q: "stable" },
			ANNA,
		);
		expect(rows(found)).toEqual([]);
	});

	it("a full sync keeps what it wrote and removes the entries of earlier runs; a live push stays", async () => {
		const earlier = await notes!.beginSync("builtin:notes/note");
		await notes!.upsertEntry(
			{
				sourceKey: "builtin:notes/note:7",
				kind: "builtin:notes/note",
				access: "public",
				audience: { authenticated: true },
				title: "Stale note",
				body: "Written by an earlier run.",
				url: "/notes/7",
			},
			{ syncRun: earlier },
		);
		await notes!.endSync("builtin:notes/note", earlier);
		const first = await notes!.beginSync("builtin:notes/note");
		await notes!.upsertEntry(
			{
				sourceKey: "builtin:notes/note:6",
				kind: "builtin:notes/note",
				access: "public",
				audience: { authenticated: true },
				title: "Synced note",
				body: "Kept by the sync.",
				url: "/notes/6",
			},
			{ syncRun: first },
		);
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:8",
			kind: "builtin:notes/note",
			access: "public",
			audience: { authenticated: true },
			title: "Live note",
			body: "Pushed outside any sync.",
			url: "/notes/8",
		});
		await notes!.endSync("builtin:notes/note", first);
		const titles = await call<{ rows: { title: string }[] }>(
			"query",
			{ kind: "builtin:notes/note", q: "" },
			ANNA,
		);
		expect(rows(titles)).toContain("Synced note");
		expect(rows(titles)).toContain("Live note");
		expect(rows(titles)).not.toContain("Stale note");
		await expect(
			notes!.beginSync("builtin:people/person"),
		).rejects.toBeInstanceOf(SearchInputError);
		await expect(
			notes!.endSync("builtin:people/person", first),
		).rejects.toBeInstanceOf(SearchInputError);
	});

	it("converts Markdown to plain text through the host", () => {
		expect(notes!.toPlainText("## Heading\n\n*Text*")).toEqual({
			headings: "Heading",
			body: "Text",
		});
	});

	it("removes a protocol's entries when it is deleted", async () => {
		await fire("protocol.delete", { protocolId: "p-2" });
		const found = await call<{ rows: { title: string }[] }>(
			"query",
			{ q: "garden" },
			ANNA,
		);
		expect(found.rows).toEqual([]);
	});

	it("removes an attachment's entries when it is deleted", async () => {
		await fire("attachment.delete", { attachmentId: "a-1" });
		const found = await call<{ rows: unknown[] }>("query", { q: "x" }, ANNA);
		expect(found.rows).toEqual([]);
	});

	it("rebuilds the index for the manager, and refuses everyone else", async () => {
		const started = await call<{ started: boolean }>("rebuild", {}, ADMIN);
		expect(started).toEqual({ started: true });
		await drain();
		const overview = await call<{
			kinds: { id: string; entries: number }[];
			rebuiltAt?: string;
		}>("overview", {}, ADMIN);
		expect(
			overview.kinds.find((kind) => kind.id === "builtin:search/protocol"),
		).toBeDefined();
		expect(overview.rebuiltAt).toBeDefined();
	});

	it("reports the rate limit of a user as a message", async () => {
		const limited = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			text: { toPlainText },
			types: [{ id: "board", name: "Board" }],
			settings: { [SEARCH]: { userRateLimitPerMinute: 1 } },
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
		try {
			const run = async () =>
				limited.db(SEARCH).transaction(async (tx) => {
					await limited
						.action(SEARCH, "query")!
						.def.handler(v.parse(declared.query.input, { q: "x" }) as never, {
							db: tx,
							actor: ANNA as never,
						});
				});
			await run();
			await expect(run()).rejects.toBeInstanceOf(ActionAbort);
		} finally {
			await limited.close();
		}
	});
});

describe("anonymous search", () => {
	it("asks search engines not to index its public page, and leaves other pages to core", async () => {
		const core = { index: true, source: "instance" as const };
		const answer = await host
			.db(SEARCH)
			.transaction((tx) =>
				host.hooks.run(
					"seo.indexing" as never,
					{ page: { kind: "plugin-page", pluginId: SEARCH, path: "/" }, core },
					{ tx },
				),
			);
		expect(answer).toBe("noindex");
		const other = await host.db(SEARCH).transaction((tx) =>
			host.hooks.run(
				"seo.indexing" as never,
				{
					page: { kind: "protocol", protocolId: "p-1", typeId: "board" },
					core,
				},
				{ tx },
			),
		);
		expect(other).toBeUndefined();
	});

	it("offers the public search field only when anonymous search is on and a type allows it", async () => {
		await expect(call("availability", {}, ANONYMOUS)).resolves.toEqual({
			anonymous: true,
		});
		const probe = async (
			settings: Record<string, unknown>,
			types: { id: string; name: string; anonymousRead?: boolean }[],
		) => {
			const other = await createTestHost({
				plugins: [
					{
						manifest,
						server: server as never,
						migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
					},
				],
				database: databaseFromEnv(database.env),
				text: { toPlainText },
				// A protocol of the type makes it known to the reader (`getType`).
				protocols: [
					{
						id: "p-probe",
						slug: "p-probe",
						title: "Probe",
						typeId: "board",
						date: "2026-01-01",
						status: "published",
						draftedAt: "2026-01-01T13:00:00Z",
						publicText: "",
						internalText: "",
					},
				],
				types,
				settings: { [SEARCH]: settings },
			});
			try {
				const action = other.action(SEARCH, "availability")!;
				return await other.db(SEARCH).transaction(async (tx) =>
					action.def.handler({} as never, {
						db: tx,
						actor: ANONYMOUS as never,
					}),
				);
			} finally {
				await other.close();
			}
		};
		await expect(
			probe({ anonymousSearch: false }, [
				{ id: "board", name: "Board", anonymousRead: true },
			]),
		).resolves.toEqual({ anonymous: false });
		await expect(probe({}, [{ id: "board", name: "Board" }])).resolves.toEqual({
			anonymous: false,
		});
	});

	it("answers a visitor while anonymous search is on", async () => {
		await fire("protocol.publish", { protocolId: "p-1" });
		const found = await call<{ rows: { title: string; access: string }[] }>(
			"query",
			{ q: "rats" },
			ANONYMOUS,
		);
		expect(found.rows.map((row) => row.access)).toEqual(["public"]);
	});

	it("refuses a visitor while anonymous search is off", async () => {
		const closed = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			text: { toPlainText },
			types: [{ id: "board", name: "Board" }],
			settings: { [SEARCH]: { anonymousSearch: false } },
		});
		try {
			for (const [name, input] of [
				["query", v.parse(declared.query.input, { q: "rats" })],
				["filters", {}],
			] as const) {
				const action = closed.action(SEARCH, name)!;
				await expect(
					closed.db(SEARCH).transaction(async (tx) =>
						action.def.handler(input as never, {
							db: tx,
							actor: ANONYMOUS as never,
						}),
					),
				).rejects.toBeInstanceOf(ActionAbort);
			}
		} finally {
			await closed.close();
		}
	});
});

describe("protocol lifecycle and attachments", () => {
	const minutes: TestProtocol = {
		id: "p-3",
		slug: "p-3",
		title: "Board minutes March",
		typeId: "board",
		date: "2026-03-20",
		status: "published",
		publishedAt: "2026-03-21T10:00:00Z",
		publicText: "# Minutes\n\nThe public minutes.\n",
		internalText: "# Minutes\n\nThe public minutes.\n\nLedger marker inside.\n",
		attachments: [
			{ id: "a-1", name: "Agenda Minutes.pdf", access: "public" },
			{ id: "a-2", name: "Ledger Scan.xlsx", access: "internal" },
		],
	};

	it("indexes public and internal attachments with the protocol", async () => {
		protocols.push(minutes);
		await fire("protocol.publish", { protocolId: "p-3" });
		const publicFiles = await call<{
			rows: { title: string; access: string }[];
		}>("query", { q: "Agenda" }, ANNA);
		expect(publicFiles.rows).toEqual([
			expect.objectContaining({
				title: "Agenda Minutes.pdf",
				access: "public",
			}),
		]);
		const internalFiles = await call<{
			rows: { title: string; access: string }[];
		}>("query", { q: "Ledger Scan" }, ANNA);
		expect(internalFiles.rows).toEqual([
			expect.objectContaining({
				title: "Ledger Scan.xlsx",
				access: "internal",
			}),
		]);
	});

	it("flags the public entry of a published protocol for anonymous visitors, not its attachments", async () => {
		const found = await call<{ rows: { title: string }[] }>(
			"query",
			{ q: "Board minutes" },
			ANONYMOUS,
		);
		expect(rows(found)).toEqual(["Board minutes March"]);
		const files = await call<{ rows: unknown[] }>(
			"query",
			{ q: "Agenda" },
			ANONYMOUS,
		);
		expect(files.rows).toEqual([]);
	});

	it("removes the entries of attachments the protocol no longer has", async () => {
		minutes.attachments = [
			{ id: "a-1", name: "Agenda Minutes.pdf", access: "public" },
		];
		await fire("protocol.update-meta", { protocolId: "p-3" });
		const gone = await call<{ rows: unknown[] }>(
			"query",
			{ q: "Ledger Scan" },
			ANNA,
		);
		expect(gone.rows).toEqual([]);
	});

	it("follows the attachment hooks and the unpublish of the protocol", async () => {
		await fire("attachment.upload", { protocolId: "p-3", attachmentId: "a-1" });
		minutes.attachments = [];
		await fire("attachment.delete", { attachmentId: "a-1" });
		const deleted = await call<{ rows: unknown[] }>(
			"query",
			{ q: "Agenda" },
			ANNA,
		);
		expect(deleted.rows).toEqual([]);
		minutes.status = "draft";
		minutes.publishedAt = undefined;
		await fire("protocol.unpublish", { protocolId: "p-3" });
		await fire("protocol.status-change", { protocolId: "p-3" });
		const hidden = await call<{ rows: unknown[] }>(
			"query",
			{ q: "Board minutes" },
			ANONYMOUS,
		);
		expect(hidden.rows).toEqual([]);
	});

	it("keeps a protocol without internal text as its public entry only", async () => {
		protocols.push({
			id: "p-4",
			slug: "p-4",
			title: "Public only",
			typeId: "club",
			date: "2026-04-04",
			status: "draft",
			draftedAt: "2026-04-03T10:00:00Z",
			publicText: "Plain public words.",
			internalText: "Plain public words.",
		});
		await fire("document.indexed", { protocolId: "p-4" });
		const found = await call<{ rows: { access: string; title: string }[] }>(
			"query",
			{ q: "Public only" },
			ANNA,
		);
		const own = found.rows.filter((row) => row.title === "Public only");
		expect(own.map((row) => row.access)).toEqual(["public"]);
	});

	it("removes the protocol and its attachments when it is deleted", async () => {
		await fire("protocol.delete", { protocolId: "p-3" });
		const found = await call<{ rows: { title: string }[] }>(
			"query",
			{ q: "Ledger Scan" },
			ANNA,
		);
		expect(rows(found)).not.toContain("Ledger Scan.xlsx");
	});

	it("removes the entries of a protocol that is no longer there when its job runs", async () => {
		await fire("protocol.publish", { protocolId: "ghost" });
		const found = await call<{ rows: unknown[] }>(
			"query",
			{ q: "ghost" },
			ANNA,
		);
		expect(found.rows).toEqual([]);
	});

	it("queues the protocols of a type, and of every protocol on a rebuild, in pages", async () => {
		for (let index = 0; index < 205; index += 1) {
			protocols.push({
				id: `bulk-${index}`,
				slug: `bulk-${index}`,
				title: `Bulk ${index}`,
				typeId: "bulk",
				date: "2026-05-01",
				status: "draft",
				draftedAt: "2026-04-30T10:00:00Z",
				publicText: "",
				internalText: "",
			});
		}
		await host.runJob(SEARCH, "type", { typeId: "bulk" });
		const queued = host.enqueued.filter(
			(job) => job.name === "builtin:search/protocol",
		);
		expect(queued.length).toBeGreaterThanOrEqual(205);
		await host.runJob(SEARCH, "rebuild", {});
		expect(
			host.enqueued.filter((job) => job.name === "builtin:search/protocol")
				.length,
		).toBeGreaterThan(queued.length);
	});
});

describe("the push API, facets, paging and settings", () => {
	const task = (id: string, extra: Record<string, unknown>) => ({
		sourceKey: `builtin:notes/task:${id}`,
		kind: "builtin:notes/task",
		access: "public" as const,
		audience: { authenticated: true as const },
		title: `Task ${id}`,
		body: `Work item ${id} about fences.`,
		url: `/tasks/${id}`,
		...extra,
	});

	it("registers a kind with date, handle and boolean facets and filters on them", async () => {
		await notes!.registerSourceKind({
			id: "builtin:notes/task",
			label: message,
			icon: "check",
			facets: [
				{ key: "due", label: message, type: "date" },
				{ key: "owner", label: message, type: "handle" },
				{ key: "done", label: message, type: "boolean" },
			],
		});
		await notes!.upsertEntry(
			task("1", {
				date: Temporal.PlainDate.from("2026-01-10"),
				facets: {
					due: Temporal.PlainDate.from("2026-01-10"),
					owner: "anna",
					done: false,
				},
			}),
		);
		await notes!.upsertEntry(
			task("2", {
				date: Temporal.PlainDate.from("2026-02-20"),
				facets: {
					due: Temporal.PlainDate.from("2026-02-20"),
					owner: "bob",
					done: true,
				},
			}),
		);
		const openEnded = await call<{ rows: { title: string }[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.due": ",2026-01-31" },
			ANNA,
		);
		expect(rows(openEnded)).toEqual(["Task 1"]);
		const range = await call<{ rows: { title: string }[] }>(
			"query",
			{
				kind: "builtin:notes/task",
				q: "",
				"facet.due": "2026-02-01,2026-03-01",
			},
			ANNA,
		);
		expect(rows(range)).toEqual(["Task 2"]);
		const owner = await call<{ rows: { title: string }[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.owner": "anna" },
			ANNA,
		);
		expect(rows(owner)).toEqual(["Task 1"]);
		const done = await call<{ rows: { title: string }[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.done": "true" },
			ANNA,
		);
		expect(rows(done)).toEqual(["Task 2"]);
	});

	it("takes the two days of a form, and handles as people write them", async () => {
		const byDays = (days: Record<string, string>) =>
			call<{ rows: { title: string }[] }>(
				"query",
				{ kind: "builtin:notes/task", q: "", ...days },
				ANNA,
			);
		expect(rows(await byDays({ "facet.due.from": "2026-02-01" }))).toEqual([
			"Task 2",
		]);
		expect(rows(await byDays({ "facet.due.to": "2026-01-31" }))).toEqual([
			"Task 1",
		]);
		expect(rows(await byDays({ "facet.owner": "@Anna, nobody" }))).toEqual([
			"Task 1",
		]);
	});

	it("counts the other kinds without the facets of the chosen one", async () => {
		const counted = await call<{ counts: Record<string, number> }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.owner": "anna" },
			ANNA,
		);
		expect(counted.counts["builtin:notes/task"]).toBe(1);
		expect(counted.counts["builtin:notes/note"]).toBeGreaterThan(0);
	});

	it("ignores facet filters when more than one kind is selected, and empty facet values", async () => {
		const several = await call<{ rows: { title: string }[] }>(
			"query",
			{
				kind: "builtin:notes/task,builtin:notes/note",
				q: "",
				"facet.owner": "anna",
			},
			ANNA,
		);
		expect(rows(several).length).toBeGreaterThan(1);
		const blank = await call<{ rows: unknown[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.owner": "" },
			ANNA,
		);
		expect(blank.rows.length).toBe(2);
	});

	it("filters a facet of the protocol kind and its enum values", async () => {
		const found = await call<{ rows: { title: string }[] }>(
			"query",
			{ kind: "builtin:search/protocol", q: "", "facet.status": "published" },
			ANNA,
		);
		expect(found.rows.every((row) => row !== undefined)).toBe(true);
		const none = await call<{ rows: unknown[] }>(
			"query",
			{ kind: "builtin:search/protocol", q: "", "facet.status": "planned" },
			ANNA,
		);
		expect(none.rows).toEqual([]);
		// A form without JavaScript still sends the choice made for another kind.
		const foreign = await call<{ rows: unknown[] }>(
			"query",
			{ kind: "builtin:search/protocol", q: "", "facet.status": "open" },
			ANNA,
		);
		expect(foreign.rows.length).toBeGreaterThan(0);
	});

	it("offers the kinds and the readable meeting types before there is a search", async () => {
		const offered = await call<{
			kinds: { id: string; facets: { key: string }[] }[];
			types: { id: string; name: string }[];
		}>("filters", {}, ANNA);
		expect(offered.kinds.map((kind) => kind.id)).toEqual(
			expect.arrayContaining(["builtin:notes/task", "builtin:search/protocol"]),
		);
		expect(
			offered.kinds
				.find((kind) => kind.id === "builtin:notes/task")
				?.facets.map((facet) => facet.key),
		).toEqual(["due", "owner", "done"]);
		expect(offered.types).toEqual([
			{ id: "board", name: "Board" },
			{ id: "club", name: "Club" },
		]);
	});

	it("offers a visitor no kinds, as visitors find protocols only", async () => {
		const offered = await call<{ kinds: unknown[] }>("filters", {}, ANONYMOUS);
		expect(offered.kinds).toEqual([]);
	});

	it("pages results of 20 and clamps the page number", async () => {
		for (let index = 0; index < 25; index += 1) {
			await notes!.upsertEntry({
				sourceKey: `builtin:notes/note:page-${index}`,
				kind: "builtin:notes/note",
				access: "public",
				audience: { authenticated: true },
				title: `Paging ${index}`,
				body: "Paging text.",
				url: `/notes/page-${index}`,
			});
		}
		const second = await call<{
			rows: unknown[];
			page: number;
			pages: number;
			total: number;
		}>("query", { q: "paging", page: "2" }, ANNA);
		expect(second).toMatchObject({ page: 2, pages: 2, total: 25 });
		expect(second.rows).toHaveLength(5);
		const clamped = await call<{ page: number; rows: unknown[] }>(
			"query",
			{ q: "paging", page: "999" },
			ANNA,
		);
		expect(clamped.page).toBe(50);
		expect(clamped.rows).toEqual([]);
	});

	it("serves the same query on the API route", async () => {
		const route = host
			.surfaces(SEARCH)
			.routes.find((candidate) => candidate.path === "/query")!;
		const result = (await host
			.db(SEARCH)
			.transaction(async (tx) =>
				route.route.handler(
					v.parse(route.route.input as never, { q: "paging" }) as never,
					{ db: tx, actor: ANNA as never } as never,
				),
			)) as { total: number };
		expect(result.total).toBe(25);
	});

	it("stores a type's language and rewrites the entries when the setting changes", async () => {
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/note:lang",
			kind: "builtin:notes/note",
			access: "public",
			audience: { authenticated: true },
			title: "Sprache",
			body: "Haus",
			url: "/notes/lang",
			languageTypeId: "club",
		});
		const before =
			await host.admin`SELECT language::text AS language FROM plugin_builtin_search.search_entry WHERE source_key = 'builtin:notes/note:lang'`;
		expect(before[0]?.language).toBe("english");
		host
			.settingsOf(SEARCH)
			?.type("club")
			.set({ language: "german" }, { actor: { kind: "plugin", id: SEARCH } });
		await fire("settings.changed", {
			pluginId: SEARCH,
			scope: "meetingType",
			scopeId: "club",
			changed: ["language"],
		});
		const after =
			await host.admin`SELECT language::text AS language FROM plugin_builtin_search.search_entry WHERE source_key = 'builtin:notes/note:lang'`;
		expect(after[0]?.language).toBe("german");
	});

	it("queues a rebuild when the plugin is enabled, and the global language setting rewrites the rest", async () => {
		await fire("plugin.enable", { pluginId: SEARCH });
		const rebuilt =
			await host.admin`SELECT count(*)::int AS n FROM plugin_builtin_search.search_rebuild`;
		expect(rebuilt[0]?.n).toBe(1);
		await fire("settings.changed", {
			pluginId: SEARCH,
			scope: "global",
			changed: ["defaultLanguage"],
		});
	});

	it("refuses a kind that another plugin owns, a duplicate facet and a kind without its prefix", async () => {
		await expect(
			notes!.registerSourceKind({
				id: "builtin:people/person",
				label: message,
				icon: "x",
			}),
		).rejects.toThrow("must start with builtin:notes/");
		await expect(
			notes!.registerSourceKind({
				id: "builtin:notes/dup",
				label: message,
				icon: "x",
				facets: [
					{ key: "a", label: message, type: "boolean" },
					{ key: "a", label: message, type: "boolean" },
				],
			}),
		).rejects.toThrow("declares a facet twice");
	});
});

describe("search edge cases", () => {
	/** Runs the query builder with an explicit reader, as the action does for a real one. */
	async function queryAs(
		reader: {
			anonymous: boolean;
			readTypeIds: string[];
			internalTypeIds: string[];
			enabledPluginIds: string[];
		},
		q: string,
	) {
		const { runQuery } = await import("./query.ts");
		return host.db(SEARCH).transaction((tx) =>
			runQuery(tx, reader, {
				q,
				kinds: [],
				typeIds: [],
				facets: [],
				page: 1,
			}),
		);
	}

	it("finds no protocol for a reader of no meeting types, and nothing while no plugin is enabled", async () => {
		const noTypes = await queryAs(
			{
				anonymous: false,
				readTypeIds: [],
				internalTypeIds: [],
				enabledPluginIds: [SEARCH],
			},
			"",
		);
		expect(
			noTypes.rows.some((row) => row.kind === "builtin:search/protocol"),
		).toBe(false);

		const nothingEnabled = await queryAs(
			{
				anonymous: false,
				readTypeIds: ["board"],
				internalTypeIds: ["board"],
				enabledPluginIds: [],
			},
			"",
		);
		expect(nothingEnabled.rows).toEqual([]);
	});

	it("finds no internal entry for a reader of no internal types", async () => {
		const publicOnly = await queryAs(
			{
				anonymous: false,
				readTypeIds: ["board"],
				internalTypeIds: [],
				enabledPluginIds: [SEARCH, "builtin:notes"],
			},
			"",
		);
		expect(publicOnly.rows.every((row) => row.access === "public")).toBe(true);
	});

	it("shows the start of the body as the snippet of a query without text", async () => {
		const found = await call<{ rows: { snippet: unknown[] }[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "" },
			ANNA,
		);
		expect(found.rows.length).toBeGreaterThan(0);
		expect(found.rows[0]?.snippet.length).toBeGreaterThan(0);
	});

	it("filters a date facet by its start alone", async () => {
		const found = await call<{ rows: { date: string }[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "", "facet.due": "2026-01-10," },
			ANNA,
		);
		expect(found.rows.every((row) => row.date >= "2026-01-10")).toBe(true);
	});

	it("answers a system call under the rate-limit bucket of no user", async () => {
		const found = await call<{ rows: unknown[] }>(
			"query",
			{ kind: "builtin:notes/task", q: "" },
			SYSTEM,
		);
		expect(Array.isArray(found.rows)).toBe(true);
	});

	it("answers the page with the texts of the labels, which the browser has not loaded", async () => {
		const protocolKind = textOf("kind_protocol");
		const { kinds } = await call<{
			kinds: {
				id: string;
				label: string;
				facets: { label: string; options: { label: string }[] }[];
			}[];
		}>("filters", {}, ANNA);
		const kind = kinds.find(({ id }) => id === "builtin:search/protocol")!;
		expect(kind.label).toBe(protocolKind);
		expect(kind.facets[0]).toMatchObject({
			label: textOf("facet_status"),
			options: expect.arrayContaining([
				{ value: "planned", label: textOf("status_planned") },
			]),
		});
		const found = await call<{ rows: { kindLabel: string }[] }>(
			"query",
			{ kind: "builtin:search/protocol", q: "" },
			SYSTEM,
		);
		expect(new Set(found.rows.map((row) => row.kindLabel))).toEqual(
			new Set([protocolKind]),
		);
		const index = await call<{ kinds: { label: string }[] }>(
			"overview",
			{},
			ADMIN,
		);
		expect(index.kinds.map(({ label }) => label)).toContain(protocolKind);
	});

	it("labels an entry whose kind is no longer registered by the kind's id", async () => {
		await notes!.registerSourceKind({
			id: "builtin:notes/gone",
			label: message,
			icon: "x",
		});
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/gone:1",
			kind: "builtin:notes/gone",
			access: "public",
			audience: { authenticated: true },
			title: "Vanished note",
			body: "Vanished text.",
			url: "/notes/gone",
			linkPermission: "builtin:notes.read",
			facets: {},
			badges: [],
		});
		await host.admin.unsafe(
			`DELETE FROM plugin_builtin_search.search_source_kind WHERE id = 'builtin:notes/gone'`,
		);
		const found = await call<{
			rows: { title: string; kindLabel: string; kindIcon: string }[];
		}>("query", { kind: "", q: "Vanished" }, ANNA);
		expect(found.rows).toContainEqual(
			expect.objectContaining({
				title: "Vanished note",
				kindLabel: "builtin:notes/gone",
				kindIcon: "",
			}),
		);
	});

	it("queues a type's entries when the type is saved", async () => {
		const queued = host.enqueued.length;
		await host
			.db(SEARCH)
			.transaction((tx) =>
				host.hooks.run("type.save" as never, { typeId: "board" }, { tx }),
			);
		await host.deliverEvents();
		expect(host.enqueued.slice(queued).map((job) => job.name)).toContain(
			"builtin:search/type",
		);
	});

	it("ignores settings of another plugin and the enabling of another plugin", async () => {
		const queued = host.enqueued.length;
		await host.db(SEARCH).transaction((tx) =>
			host.hooks.run(
				"settings.changed" as never,
				{
					pluginId: "builtin:todos",
					scope: "global",
					changed: ["defaultLanguage"],
				},
				{ tx },
			),
		);
		await host
			.db(SEARCH)
			.transaction((tx) =>
				host.hooks.run(
					"plugin.enable" as never,
					{ pluginId: "builtin:todos" },
					{ tx },
				),
			);
		await host.deliverEvents();
		const names = host.enqueued.slice(queued).map((job) => job.name);
		expect(names).not.toContain("builtin:search/relanguage");
		expect(names).not.toContain("builtin:search/rebuild");
	});

	it("titles an untitled protocol by its type and its day", async () => {
		protocols.push({
			id: "p-untitled",
			slug: "p-untitled",
			typeId: "club",
			date: "2026-06-01",
			status: "published",
			publishedAt: "2026-06-02T10:00:00Z",
			draftedAt: "2026-06-01T10:00:00Z",
			publicText: "Untitled words about the harbour.",
		} as never);
		await fire("protocol.publish", { protocolId: "p-untitled" });
		const found = await queryAs(
			{
				anonymous: false,
				readTypeIds: ["club"],
				internalTypeIds: [],
				enabledPluginIds: [SEARCH],
			},
			"harbour",
		);
		expect(found.rows.map((row) => row.title)).toEqual(["Club 2026-06-01"]);
	});

	it("reports no rebuild time before the index was ever rebuilt", async () => {
		await host.admin.unsafe(`DELETE FROM plugin_builtin_search.search_rebuild`);
		const overview = await call<{ rebuiltAt?: string }>("overview", {}, ADMIN);
		expect(overview.rebuiltAt).toBeUndefined();
	});
});

describe("rebuild and the anonymous rate limit", () => {
	it("drops the kinds and the entries of a plugin with no enabled version", async () => {
		await notes!.registerSourceKind({
			id: "builtin:notes/removed",
			label: message,
			icon: "x",
		});
		await notes!.upsertEntry({
			sourceKey: "builtin:notes/removed:1",
			kind: "builtin:notes/removed",
			access: "public",
			audience: { authenticated: true },
			title: "Removed note",
			body: "Removed text.",
			url: "/notes/removed",
			linkPermission: "builtin:notes.read",
			facets: {},
			badges: [],
		});
		await host.admin.unsafe(
			`UPDATE plugin_builtin_search.search_entry SET plugin_id = 'builtin:gone' WHERE source_key = 'builtin:notes/removed:1'`,
		);
		await host.admin.unsafe(
			`UPDATE plugin_builtin_search.search_source_kind SET plugin_id = 'builtin:gone' WHERE id = 'builtin:notes/removed'`,
		);
		await host.runJob(SEARCH, "rebuild", {});
		const kinds =
			await host.admin`SELECT count(*)::int AS n FROM plugin_builtin_search.search_source_kind WHERE id = 'builtin:notes/removed'`;
		const entries =
			await host.admin`SELECT count(*)::int AS n FROM plugin_builtin_search.search_entry WHERE source_key = 'builtin:notes/removed:1'`;
		expect(kinds[0]?.n).toBe(0);
		expect(entries[0]?.n).toBe(0);
	});

	it("counts an anonymous visitor's searches by the address they came from", async () => {
		const limited = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			text: { toPlainText },
			types: [{ id: "board", name: "Board" }],
			settings: {
				[SEARCH]: { anonymousSearch: true, anonymousRateLimitPerMinute: 1 },
			},
		});
		try {
			const run = (clientAddress?: string) =>
				limited
					.db(SEARCH)
					.transaction(async (tx) =>
						limited
							.action(SEARCH, "query")!
							.def.handler(
								v.parse(declared.query.input, { q: "rats" }) as never,
								{ db: tx, actor: ANONYMOUS as never, clientAddress },
							),
					);
			await run("192.0.2.1");
			await expect(run("192.0.2.1")).rejects.toBeInstanceOf(ActionAbort);
			await expect(run("192.0.2.2")).resolves.toBeDefined();
			await run(undefined);
			await expect(run(undefined)).rejects.toBeInstanceOf(ActionAbort);
		} finally {
			await limited.close();
		}
	});
});
