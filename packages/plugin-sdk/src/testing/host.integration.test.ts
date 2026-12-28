import { sql } from "drizzle-orm";
import * as v from "valibot";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import type { ServerContext } from "../plugin/context.ts";
import { AccessDenied } from "../plugin/errors.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import { defineServer } from "../plugin/define.ts";
import type { TestHost, TestPlugin, TestProtocol, TestRule } from "./host.ts";
import { createTestHost, databaseFromEnv } from "./host.ts";
import type { SyntaxNode } from "../syntax/types.ts";
import type { ActorRef } from "../runtime/acting.ts";
import { FakeClock } from "./clock.ts";
import { Temporal } from "../time/index.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";

vi.mock("../../../../tests/fixtures/plugins/example-hello/i18n.gen.js", () =>
	sampleMessages("plugin_example_hello_", [
		"title",
		"description",
		"permission_greet",
		"setting_greeting",
		"greeting",
		"greet_button",
		"reset_title",
		"reset_button",
	]),
);
vi.mock("../../../../tests/fixtures/plugins/example-lib-v1/i18n.gen.js", () =>
	sampleMessages("plugin_example_lib_", ["title", "description"]),
);
vi.mock("../../../../tests/fixtures/plugins/example-consumer/i18n.gen.js", () =>
	sampleMessages("plugin_example_consumer_", ["title", "description"]),
);

vi.mock("../../../../tests/fixtures/plugins/example-surface/i18n.gen.js", () =>
	sampleMessages("plugin_example_surface_", [
		"title",
		"description",
		"permission_use",
		"docs_note",
		"starred",
		"marker",
		"trigger_note_taken",
		"greet",
		"no_greeting",
	]),
);

const fixture = (name: string) => `../../../../tests/fixtures/plugins/${name}`;

async function load(name: string, migrations?: string): Promise<TestPlugin> {
	const base = fixture(name);
	const manifest = (await import(`${base}/manifest.ts`)).default;
	const server = await import(`${base}/server.ts`).then(
		(module) => module.default,
		() => undefined,
	);
	return { manifest, server, migrations };
}

describe("createTestHost over PostgreSQL", () => {
	const database = useTestDatabase();
	let host: TestHost;
	beforeAll(async () => {
		const scratch = await database;
		host = await createTestHost({
			plugins: [
				await load("example-hello"),
				await load("example-lib-v1"),
				await load("example-consumer"),
			],
			database: databaseFromEnv(scratch.env),
		});
		return async () => host.close();
	});

	it("resolves and runs the enabled plugins in dependency order", () => {
		expect(host.order).toEqual([
			"example:hello",
			"example:lib",
			"example:consumer",
		]);
		expect([...host.failures]).toEqual([]);
	});

	it("registers the action of a plugin and its handler runs with its setting", async () => {
		const action = host.action("example:hello" as PluginId, "greet");
		expect(action?.def.permission).toBe("example:hello.greet");
	});

	it("runs an action at system level when the test names no actor", async () => {
		const action = host.action("example:hello" as PluginId, "greet")!;
		await expect(
			action.def.handler({ name: "Ada" } as never, {} as never),
		).resolves.toEqual({ text: expect.stringContaining("Ada!") });
	});

	it("gives a consumer the exports of an installed dependency in range", () => {
		expect(host.exportsOf("example:lib" as PluginId)).toMatchObject({
			greet: expect.any(Function),
		});
	});

	it("gives each plugin its own schema through its own database handle", async () => {
		const db = host.db("example:hello" as PluginId);
		// raw-sql: a check that the handle is connected on the plugin's own schema.
		const rows = await db.execute<{ schema: string }>(
			sql`SELECT current_schema() AS schema`,
		);
		expect(rows[0]?.schema).toBe("plugin_example_hello");
	});
});

/** The plugin with another server that changes protocols at system level. */
const writer = (
	plugin: Awaited<ReturnType<typeof load>>,
	server: never,
): Awaited<ReturnType<typeof load>> => ({
	...plugin,
	server,
	manifest: {
		...plugin.manifest,
		protocolAccess: ["edit", "create", "lifecycle", "attachments"],
	},
});

describe("the testkit's protocol reader", () => {
	const database = useTestDatabase();

	it("serves a protocol's public blocks as its tree, and applies a block write to the public blocks it names", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const blocks = [
			{
				pluginId: "example:notes",
				lang: "note",
				access: "public" as const,
				data: { n: 1 },
				body: "one",
			},
			{
				pluginId: "example:notes",
				lang: "note",
				access: "internal" as const,
				data: {},
				body: "secret",
			},
		];
		const host = await createTestHost({
			plugins: [writer(hello, server)],
			database: databaseFromEnv((await database).env),
			protocols: [
				{ id: "t", publicText: "", internalText: "", blocks },
				{ id: "u", publicText: "", internalText: "" },
			],
		});
		try {
			const ctx = captured!;
			const tree = await ctx.protocols.readTree("t", { version: "public" });
			expect(tree?.children.map((node) => node.lang)).toEqual(["note"]);
			const internalTree = await ctx.protocols.readTree("t", {
				version: "internal",
			});
			expect(internalTree?.children.map((node) => node.lang)).toEqual([
				"note",
				"note",
			]);
			expect(
				await ctx.protocols.readTree("zz", { version: "public" }),
			).toBeUndefined();
			expect(
				await ctx.protocols.readTree("u", { version: "public" }),
			).toBeUndefined();
			expect(
				await ctx.protocols.editBlocks({
					protocolId: "t",
					lang: "note",
					change: (block) => ({ body: `${block.body}!` }),
				}),
			).toEqual({ changed: true });
			expect(blocks[0]!.body).toBe("one!");
			expect(blocks[1]!.body).toBe("secret");
			expect(
				await ctx.protocols.editBlocks({
					protocolId: "t",
					lang: "other",
					change: () => undefined,
				}),
			).toEqual({ changed: false });
			expect(
				await ctx.protocols.editBlocks({
					protocolId: "u",
					lang: "note",
					change: () => ({ body: "x" }),
				}),
			).toEqual({ changed: false });
			expect(
				await ctx.protocols.editBlocks({
					protocolId: "zz",
					lang: "note",
					change: () => ({ body: "x" }),
				}),
			).toEqual({ changed: false });
		} finally {
			await host.close();
		}
	});

	it("keeps a planned protocol's front matter in its record, and drops a key that is removed", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [writer(hello, server)],
			database: databaseFromEnv((await database).env),
			protocols: [],
		});
		try {
			const ctx = captured!;
			const { protocolId } = await ctx.protocols.create({
				typeId: "t",
				originKey: "planned-readback",
				date: Temporal.PlainDate.from("2027-02-01"),
				frontMatter: { location: "Hall" },
				agenda: [],
			});
			const text = await ctx.protocols.readText(protocolId, {
				version: "public",
			});
			expect(text).toContain("date: 2027-02-01");
			expect(text).toContain('location: "Hall"');
			await expect(
				ctx.protocols.editFrontMatter({
					protocolId,
					key: "location",
					change: () => undefined,
				}),
			).resolves.toEqual({ changed: true });
			expect(
				await ctx.protocols.readText(protocolId, { version: "public" }),
			).not.toContain("location");
			await expect(
				ctx.protocols.editFrontMatter({
					protocolId,
					key: "date",
					change: () => "2027-02-08 18:30",
				}),
			).resolves.toEqual({ changed: true });
			expect(
				await ctx.protocols.readText(protocolId, { version: "public" }),
			).toContain("date: 2027-02-08 18:30");
			await ctx.protocols.editFrontMatter({
				protocolId,
				key: "date",
				change: () => "2027-03-01",
			});
			expect(
				await ctx.protocols.readText(protocolId, { version: "public" }),
			).toContain("date: 2027-03-01");
			// Without front matter or agenda, a planned protocol starts with none; another key stays when one is deleted.
			await ctx.protocols.create({
				typeId: "t",
				originKey: "planned-other",
				date: Temporal.PlainDate.from("2027-02-02"),
			} as never);
			await expect(
				ctx.protocols.editFrontMatter({
					protocolId: "no-such-planned",
					key: "date",
					change: () => "x",
				}),
			).resolves.toEqual({ changed: false });
			// The same origin key returns the planned protocol it created, and a deletion forgets the key.
			await expect(
				ctx.protocols.create({
					typeId: "t",
					originKey: "planned-readback",
					date: Temporal.PlainDate.from("2027-02-01"),
					frontMatter: {},
					agenda: [],
				}),
			).resolves.toEqual({ protocolId, created: false });
			await expect(
				ctx.protocols.deletePlanned("no-such-planned"),
			).resolves.toEqual({ deleted: false });
			await expect(ctx.protocols.deletePlanned(protocolId)).resolves.toEqual({
				deleted: true,
			});
			const again = await ctx.protocols.create({
				typeId: "t",
				originKey: "planned-readback",
				date: Temporal.PlainDate.from("2027-02-01"),
				frontMatter: {},
				agenda: [],
			});
			expect(again.created).toBe(true);
		} finally {
			await host.close();
		}
	});

	it("lists the given meeting types to a plugin with their recurrence, and their readers", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			types: [
				{
					id: "t1",
					name: "Board",
					readers: { everyone: false, groups: ["board"] },
					recurrence: {
						rrule: "FREQ=MONTHLY;BYDAY=1TU",
						dtstart: "2027-01-05T19:00:00",
					},
				},
				{ id: "t2", name: "Open" },
				{ id: "t3", name: "Closed", internalReaders: ["u-in"] },
			],
		});
		try {
			const ctx = captured!;
			// Only its internal readers, and the system, are listed the type that names some.
			const closed = async (
				actor: Parameters<typeof host.as>[0],
				level?: "public",
			) =>
				(
					await host.as(actor, () =>
						ctx.types.readable(level === undefined ? {} : { level }),
					)
				).some((type) => type.id === "t3");
			expect(await closed({ kind: "system" })).toBe(true);
			expect(await closed({ kind: "user", id: "u-in" })).toBe(true);
			expect(await closed({ kind: "user", id: "u-out" })).toBe(false);
			expect(await closed({ kind: "anonymous" })).toBe(false);
			expect(await closed({ kind: "anonymous" }, "public")).toBe(true);
			const listed = (await ctx.types.readable()).slice(0, 2);
			expect(listed).toEqual([
				expect.objectContaining({
					id: "t1",
					shortName: "Board",
					recurrence: expect.objectContaining({ rrule: expect.any(String) }),
				}),
				expect.objectContaining({ id: "t2", shortName: "Open" }),
			]);
			expect(listed[1]).not.toHaveProperty("recurrence");
			await expect(ctx.types.readers("t1")).resolves.toEqual({
				everyone: false,
				groups: ["board"],
			});
			await expect(ctx.types.readers("t2")).resolves.toEqual({
				everyone: true,
				groups: [],
			});
			await expect(ctx.types.readers("zz")).resolves.toBeUndefined();
			await expect(
				host.as({ kind: "user", id: "ada" }, () => ctx.types.readers("t1")),
			).rejects.toThrow("only the system reads the groups");
		} finally {
			await host.close();
		}
	});

	it("grants internal read and editing to the accounts named in protocolAccess", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			protocols: [{ id: "a", publicText: "open", internalText: "secret" }],
			protocolAccess: { internal: ["board"], edit: ["recorder"] },
		});
		try {
			const { access } = captured!;
			const rights = (actor: ActorRef) =>
				host.as(actor, async () => [
					await access.canReadInternal("a"),
					await access.canEdit("a"),
				]);
			expect(await rights({ kind: "user", id: "board" })).toEqual([
				true,
				false,
			]);
			// Whoever edits a protocol reads its internal parts as well.
			expect(await rights({ kind: "user", id: "recorder" })).toEqual([
				true,
				true,
			]);
			expect(await rights({ kind: "user", id: "member" })).toEqual([
				false,
				false,
			]);
			expect(await rights({ kind: "user" })).toEqual([false, false]);
			expect(await rights({ kind: "anonymous" })).toEqual([false, false]);
			expect(await rights({ kind: "system" })).toEqual([true, true]);
		} finally {
			await host.close();
		}
	});

	it("serves the given protocols to a plugin, and the internal parts to the system only", async () => {
		const given: TestProtocol[] = [
			{ id: "b", publicText: "open", internalText: "open+secret" },
			{ id: "a", publicText: "open", internalText: "open+secret" },
		];
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [writer(hello, server)],
			database: databaseFromEnv((await database).env),
			protocols: given,
		});
		try {
			const ctx = captured!;
			expect(await ctx.protocols.readText("a", { version: "public" })).toBe(
				"open",
			);
			expect(await ctx.protocols.readText("a", { version: "internal" })).toBe(
				"open+secret",
			);
			expect(
				await ctx.protocols.readText("zz", { version: "internal" }),
			).toBeUndefined();
			expect((await ctx.protocols.get("a"))?.id).toBe("a");
			expect(await ctx.protocols.get("zz")).toBeUndefined();
			expect((await ctx.protocols.getBySlug("a"))?.id).toBe("a");
			expect(await ctx.protocols.getBySlug("zz")).toBeUndefined();
			expect(await ctx.protocols.getType("t")).toBeUndefined();
			expect(await ctx.attachments.list("a")).toEqual([]);
			expect(
				await ctx.protocols.readTree("a", { version: "public" }),
			).toBeUndefined();
			expect(
				await ctx.protocols.editFrontMatter({
					protocolId: "a",
					key: "attendees",
					change: () => [],
				}),
			).toEqual({ changed: true });
			expect(await ctx.protocols.listIds({ limit: 5 })).toEqual(["b", "a"]);
			expect(await ctx.protocols.listIds({ after: "a", limit: 5 })).toEqual([
				"b",
			]);
			expect(await ctx.access.canReadInternal("a")).toBe(true);
			expect(
				await host.as({ kind: "anonymous" }, () =>
					ctx.access.canReadInternal("a"),
				),
			).toBe(false);
			const pdf = async (
				id: string,
				options: {
					version?: "public" | "internal";
					blockRef?: string;
				},
				actor: ActorRef,
			) => {
				const exported = await host.as(actor, () =>
					ctx.protocols.exportPdf({ protocolId: id, ...options }),
				);
				return exported && new TextDecoder().decode(exported.bytes);
			};
			expect(await pdf("a", {}, { kind: "system" })).toBe("%PDF-fake public a");
			expect(
				await pdf(
					"a",
					{ version: "internal", blockRef: "b1" },
					{ kind: "system" },
				),
			).toBe("%PDF-fake internal a-b1");
			await expect(
				pdf("a", { version: "internal" }, { kind: "anonymous" }),
			).rejects.toThrow(AccessDenied);
			expect(await pdf("zz", {}, { kind: "system" })).toBeUndefined();
			const page = (
				options: {
					version?: "public" | "internal";
					blockRef?: string;
					locale?: string;
				},
				actor: ActorRef = { kind: "system" },
				id = "b",
			) =>
				host.as(actor, () =>
					ctx.protocols.exportHtml({ protocolId: id, ...options }),
				);
			expect(await page({})).toEqual({
				html: expect.stringContaining(
					"<title>b</title></head><body><p>open</p>",
				),
				filename: "b.html",
			});
			expect((await page({ version: "internal" }))?.html).toContain(
				"open+secret",
			);
			expect((await page({ locale: "de" }))?.html).toContain(
				'<html lang="de">',
			);
			expect(await page({ blockRef: "b1" })).toEqual({
				html: expect.stringContaining("<p>b1</p>"),
				filename: "b-b1.html",
			});
			for (const version of ["public", "internal"] as const) {
				await expect(page({ version }, { kind: "anonymous" })).rejects.toThrow(
					AccessDenied,
				);
			}
			expect(await page({}, undefined, "zz")).toBeUndefined();
			const stored = async (protocolId: string, kind: string) => {
				const found = await ctx.protocols.readStoredExport({
					protocolId,
					kind,
				});
				return found && found.filename;
			};
			expect(await stored("a", "example:hello/sheet")).toBeUndefined();
			expect(await stored("zz", "example:hello/sheet")).toBeUndefined();
			// A protocol without a slug is named by its ID.
			given[1]!.storedExports = { "example:hello/sheet": "%PDF" };
			expect(await stored("a", "example:hello/sheet")).toBe("a.pdf");
			await expect(
				host.as({ kind: "anonymous" }, () =>
					stored("a", "example:hello/sheet"),
				),
			).rejects.toThrow(AccessDenied);
			expect(await ctx.users.get("u1")).toBeUndefined();
			expect(host.surfaces("example:hello" as PluginId)).toEqual({
				actions: [],
				routes: [],
				views: [],
				live: [],
			});
			expect(host.surfaces("example:nobody" as PluginId)).toEqual({
				actions: [],
				routes: [],
				views: [],
				live: [],
			});
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's PDFs", () => {
	const database = useTestDatabase();

	it("serves the ones kept at publishing, and says when there is none", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const texts = { publicText: "open", internalText: "open+secret" };
		const publishedAt = "2027-01-02T10:00:00Z";
		const kept = new Uint8Array([1, 2, 3]);
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			protocols: [
				{ id: "draft", ...texts, pdfs: { public: kept } },
				{ id: "plain", ...texts, publishedAt },
				{ id: "given", ...texts, publishedAt, pdfs: { public: kept } },
			],
		});
		try {
			const read = async (
				protocolId: string,
				options: { version?: "internal"; blockRef?: string } = {},
			) => {
				const file = await captured!.protocols.exportPdf({
					protocolId,
					...options,
				});
				return [file!.stored, file!.bytes.length === kept.length];
			};
			expect(await read("given")).toEqual([true, true]);
			expect(await read("given", { version: "internal" })).toEqual([
				false,
				false,
			]);
			expect(await read("given", { blockRef: "b" })).toEqual([false, false]);
			expect(await read("plain")).toEqual([true, false]);
			expect(await read("draft")).toEqual([false, false]);
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's permission check", () => {
	const database = useTestDatabase();

	it("lets the system and a signed-in user pass, by the groups the test host gives", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			userGroups: { ana: ["board"] },
		});
		try {
			const ctx = captured!;
			const allowed = (actor: ActorRef, groups?: string[]) =>
				host.as(actor, () =>
					ctx.permissions.allows({
						permission: "builtin:printer.print",
						...(groups ? { groups } : {}),
					}),
				);
			expect(await allowed({ kind: "system" })).toBe(true);
			expect(await allowed({ kind: "user", id: "bo" })).toBe(true);
			expect(await allowed({ kind: "user", id: "ana" }, ["board"])).toBe(true);
			expect(await allowed({ kind: "user", id: "bo" }, ["board"])).toBe(false);
			expect(await allowed({ kind: "anonymous" })).toBe(false);
			expect(await allowed({ kind: "token", id: "t-1" })).toBe(false);
			expect(await allowed({ kind: "user" })).toBe(false);
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's confirmation of who is at the computer", () => {
	const database = useTestDatabase();

	it("counts for five minutes of the test's clock, for the user who confirmed", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
		});
		try {
			const until = (actor: ActorRef) =>
				host.as(actor, () => captured!.auth.confirmedUntil());
			const ana = { kind: "user", id: "ana" } as const;
			expect(await until(ana)).toBeUndefined();
			host.confirmIdentity("ana");
			expect(await until(ana)).toEqual(host.clock.now().add({ minutes: 5 }));
			expect(await until({ kind: "user", id: "bo" })).toBeUndefined();
			expect(await until({ kind: "system" })).toBeUndefined();
			host.clock.advance({ minutes: 5 });
			expect(await until(ana)).toBeUndefined();
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's user directory", () => {
	const database = useTestDatabase();

	it("serves the given accounts by id and by search, and an empty one by default", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const account = (id: string, name: string, username?: string) => ({
			id,
			name,
			email: `${id}@example.org`,
			locale: "en",
			...(username ? { username } : {}),
		});
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			users: [account("u2", "Zoe"), account("u1", "Amy", "amy.k")],
		});
		try {
			const ctx = captured!;
			expect((await ctx.users.get("u1"))?.name).toBe("Amy");
			expect(await ctx.users.get("nobody")).toBeUndefined();
			expect(
				(await ctx.users.search("EXAMPLE.ORG")).map((user) => user.id),
			).toEqual(["u1", "u2"]);
			expect(
				(await ctx.users.search("amy.k", { limit: 1 })).map((user) => user.id),
			).toEqual(["u1"]);
			expect(await ctx.users.search("  ")).toEqual([]);
			expect((await ctx.users.list({ limit: 5 })).map((u) => u.id)).toEqual([
				"u1",
				"u2",
			]);
			expect(
				(await ctx.users.list({ after: "u1", limit: 5 })).map((u) => u.id),
			).toEqual(["u2"]);
			// A plugin can act for these accounts; anybody else has the rights of a visitor.
			const actorFor = (id: string) => ctx.asUser(id, async () => ctx.actor());
			expect(await actorFor("u1")).toEqual({ kind: "user", id: "u1" });
			expect(await actorFor("nobody")).toEqual({ kind: "anonymous" });
		} finally {
			await host.close();
		}
	});
});

describe("ctx.audit in the testkit", () => {
	const database = useTestDatabase();

	it("writes an entry to the plugin's own _audit in its transaction, so a rollback drops it", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv(scratch.env),
		});
		try {
			const ctx = captured!;
			await ctx.db.transaction(async (tx) => {
				await ctx.audit.write(tx, {
					action: "thing.done",
					subject: "S-1",
					data: { before: 1 },
					actor: { kind: "user", id: "u1" },
				});
			});
			await expect(
				ctx.db.transaction(async (tx) => {
					await ctx.audit.write(tx, { action: "thing.undone" });
					throw new Error("rollback");
				}),
			).rejects.toThrow("rollback");
			const rows = await host.admin.unsafe(
				'SELECT action, subject, data, actor_kind, actor_id FROM "plugin_example_hello"."_audit" ORDER BY id',
			);
			expect(rows).toEqual([
				{
					action: "thing.done",
					subject: "S-1",
					data: { before: 1 },
					actor_kind: "user",
					actor_id: "u1",
				},
			]);
		} finally {
			await host.close();
		}
	});
});

describe("runJob in the testkit", () => {
	const database = useTestDatabase();

	it("runs a job a plugin defined, and refuses one that is not defined", async () => {
		const hello = await load("example-hello");
		const seen: unknown[] = [];
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				ctx.jobs.define<{ n: number }>("count", async (payload) => {
					seen.push(payload);
				});
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv(scratch.env),
		});
		try {
			await host.runJob("example:hello" as PluginId, "count", { n: 1 });
			await host.runJob("example:hello" as PluginId, "count");
			expect(seen).toEqual([{ n: 1 }, {}]);
			await expect(
				host.runJob("example:hello" as PluginId, "missing"),
			).rejects.toThrow("No job example:hello/missing");
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's plugin events", () => {
	const database = useTestDatabase();

	it("delivers a plugin's own event to its observer once, when the test delivers events", async () => {
		const hello = await load("example-hello");
		let ping:
			| { emit: (tx: never, payload: { id: string }) => Promise<unknown> }
			| undefined;
		const seen: unknown[] = [];
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				ping = ctx.events.define("ping", v.object({ id: v.string() })) as never;
				// Another event's observer: it is passed over, not run, when `ping` is delivered.
				ctx.hooks.after("example:hello/other" as never, () => {
					seen.push("other");
				});
				ctx.hooks.after("example:hello/ping" as never, (payload) => {
					seen.push(payload);
				});
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv(scratch.env),
		});
		try {
			await ping!.emit(host.db("example:hello" as PluginId) as never, {
				id: "p1",
			});
			expect(seen).toEqual([]);
			await host.deliverEvents();
			expect(seen).toEqual([{ id: "p1" }]);
			await host.deliverEvents();
			expect(seen).toHaveLength(1);
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's protocol finder", () => {
	const database = useTestDatabase();

	it("filters and pages the given and planned protocols the way the host does", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [writer(hello, server)],
			database: databaseFromEnv(scratch.env),
			protocols: [
				{ id: "b", typeId: "t", publicText: "open", internalText: "open" },
				{
					id: "a",
					typeId: "u",
					publicText: "open",
					internalText: "open",
					publishedAt: "2026-01-06T10:00:00Z",
				},
			],
		});
		try {
			const ctx = captured!;
			await ctx.protocols.create({
				originKey: "meeting-1",
				typeId: "t",
				date: Temporal.PlainDate.from("2026-02-02"),
				frontMatter: {},
				agenda: [],
			});
			const ids = async (options: Parameters<typeof ctx.protocols.find>[0]) =>
				(await ctx.protocols.find(options)).protocols.map((p) => p.id);

			expect(await ids({ limit: 10 })).toEqual(["a", "b", "planned-1"]);
			expect(await ids({ typeId: "t", limit: 10 })).toEqual(["b", "planned-1"]);
			expect(await ids({ status: "published", limit: 10 })).toEqual(["a"]);
			expect(await ids({ status: "planned", limit: 10 })).toEqual([
				"planned-1",
			]);
			expect(
				await ids({
					dateFrom: Temporal.PlainDate.from("2026-02-01"),
					limit: 10,
				}),
			).toEqual(["planned-1"]);
			expect(
				await ids({
					dateTo: Temporal.PlainDate.from("2026-01-31"),
					limit: 10,
				}),
			).toEqual(["a", "b"]);

			const first = await ctx.protocols.find({ limit: 2 });
			expect(first.protocols.map((p) => p.id)).toEqual(["a", "b"]);
			expect(first.next).toBe("2026-01-05|b");
			const second = await ctx.protocols.find({
				limit: 2,
				after: first.next,
			});
			expect(second.protocols.map((p) => p.id)).toEqual(["planned-1"]);
			expect(second.next).toBeUndefined();

			await expect(ctx.protocols.find({ limit: 0 })).rejects.toThrow(
				"limit must be 1 to 200",
			);
		} finally {
			await host.close();
		}
	});

	it("finds the public protocols by their last publish, and says what a visitor may read and a search engine index", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const text = { publicText: "open", internalText: "open" };
		const given: TestProtocol[] = [
			{ id: "a", typeId: "open", publishedAt: "2026-01-06T10:00:00Z", ...text },
			{ id: "c", typeId: "open", publishedAt: "2026-01-06T10:00:00Z", ...text },
			{
				id: "b",
				typeId: "open",
				publishedAt: "2026-01-06T10:00:00.5Z",
				indexing: "noindex",
				...text,
			},
			{ id: "d", typeId: "open", indexing: "index", ...text },
			{ id: "e", typeId: "shut", publishedAt: "2026-01-07T10:00:00Z", ...text },
		];
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			siteName: "Student council",
			types: [
				{ id: "open", name: "Open", shortName: "O", anonymousRead: true },
				{ id: "shut", name: "Shut" },
			],
			protocols: given,
		});
		try {
			const { protocols, access, seo } = captured!;
			const options = { order: "published", publicOnly: true } as const;
			const first = await protocols.find({ ...options, limit: 2 });
			expect(first.protocols.map((p) => p.id)).toEqual(["b", "c"]);
			const second = await protocols.find({
				...options,
				limit: 2,
				after: first.next,
			});
			expect(second.protocols.map((p) => p.id)).toEqual(["a"]);
			expect(second.next).toBeUndefined();
			const all = await protocols.find({ order: "published", limit: 10 });
			expect(all.protocols.map((p) => p.id)).toEqual(["e", "b", "c", "a"]);

			expect(await protocols.getType("open")).toEqual({
				id: "open",
				name: "Open",
				shortName: "O",
				anonymousRead: true,
			});
			expect(await protocols.getType("shut")).toEqual({
				id: "shut",
				name: "Shut",
				shortName: "Shut",
				anonymousRead: false,
			});

			const visitor = { kind: "anonymous" } as const;
			const readable = await Promise.all(
				["a", "d", "e", "zz"].map((id) =>
					host.as(visitor, () => access.canRead(id)),
				),
			);
			expect(readable).toEqual([true, false, false, false]);

			expect(await seo.site()).toEqual({ name: "Student council" });
			const indexed = (protocolId: string) =>
				seo.indexing({ kind: "protocol", protocolId, typeId: "open" });
			expect(await indexed("a")).toEqual({ index: true, source: "instance" });
			expect(await indexed("b")).toEqual({ index: false, source: "protocol" });
			expect(await indexed("d")).toEqual({ index: true, source: "protocol" });
			expect(await indexed("zz")).toEqual({ index: false, source: "protocol" });
			expect(
				await seo.indexing({
					kind: "plugin-page",
					pluginId: "example:hello",
					path: "/p/x/example/hello",
				}),
			).toEqual({ index: true, source: "instance" });
		} finally {
			await host.close();
		}
	});
});

describe("fake protocols in the testkit", () => {
	const database = useTestDatabase();

	it("may name their date, status and draft instant", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv(scratch.env),
			protocols: [
				{
					id: "c",
					publicText: "",
					internalText: "",
					date: "2026-03-01 18:00",
					status: "in-progress",
					draftedAt: "2026-03-01T20:00:00Z",
				},
				{ id: "d", publicText: "", internalText: "", date: "2026-03-02" },
			],
		});
		try {
			const ctx = captured!;
			expect(await ctx.protocols.get("c")).toMatchObject({
				status: "in-progress",
				date: Temporal.PlainDateTime.from("2026-03-01T18:00:00"),
				draftedAt: Temporal.Instant.from("2026-03-01T20:00:00Z"),
			});
			expect((await ctx.protocols.get("d"))?.date).toEqual(
				Temporal.PlainDate.from("2026-03-02"),
			);
		} finally {
			await host.close();
		}
	});
});

describe("agenda, tree and access of fake protocols", () => {
	const database = useTestDatabase();

	it("serves a whole tree and an agenda, records appends and lets signed-in actors read", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const scratch = await database;
		const agenda = [
			{ position: 0, anchor: "one", title: "One", internal: false },
		];
		const open: SyntaxNode = {
			type: "text",
			value: "open",
			access: "public",
		};
		const secret: SyntaxNode = {
			type: "text",
			value: "secret",
			access: "internal",
		};
		const host = await createTestHost({
			plugins: [writer(hello, server)],
			database: databaseFromEnv(scratch.env),
			protocols: [
				{
					id: "c",
					publicText: "",
					internalText: "",
					agenda,
					tree: {
						type: "root",
						access: "public",
						children: [
							{
								type: "paragraph",
								access: "public",
								children: [open, secret],
							},
						],
					},
				},
				{ id: "d", publicText: "", internalText: "" },
			],
		});
		try {
			const ctx = captured!;
			expect(
				await ctx.protocols.readTree("c", { version: "public" }),
			).toMatchObject({ children: [{ children: [open] }] });
			expect(
				await ctx.protocols.readTree("c", { version: "internal" }),
			).toMatchObject({ children: [{ children: [open, secret] }] });

			expect(await ctx.protocols.readAgenda("c")).toEqual(agenda);
			expect(await ctx.protocols.readAgenda("d")).toEqual([]);
			expect(await ctx.protocols.readAgenda("missing")).toBeUndefined();

			const append = {
				protocolId: "c",
				anchor: "one",
				markdown: "Text.",
			} as const;
			expect(await ctx.protocols.appendToItem(append)).toEqual({
				changed: true,
			});
			expect(host.itemAppends).toEqual([
				{ ...append, actor: { kind: "system" } },
			]);

			const issue = (namespace: string, count: number) =>
				ctx.protocols.issueIds({ protocolId: "c", namespace, count });
			expect(await issue("M", 2)).toEqual(["M-1001", "M-1002"]);
			expect(await issue("M", 1)).toEqual(["M-1003"]);
			expect(await issue("T", 1)).toEqual(["T-1001"]);

			const canRead = (actor: ActorRef) =>
				host.as(actor, () => ctx.access.canRead("c"));
			expect(await canRead({ kind: "user", id: "u" })).toBe(true);
			expect(await canRead({ kind: "anonymous" })).toBe(false);
		} finally {
			await host.close();
		}
	});
});

describe("jobs.cancel in the testkit", () => {
	const database = useTestDatabase();

	it("takes a plugin's queued jobs under a key off the recorded list, and the key can be queued again", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
				ctx.jobs.define<{ n: number }>("sweep", async () => {});
			},
		}) as never;
		const scratch = await database;
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv(scratch.env),
		});
		try {
			const jobs = captured!.jobs;
			await jobs.enqueue("sweep", { n: 1 }, { key: "a" });
			await jobs.enqueue("sweep", { n: 2 }, { key: "a" });
			await jobs.enqueue("sweep", { n: 3 }, { key: "b" });
			expect(await jobs.cancel("sweep", { key: "a" })).toEqual({
				cancelled: 2,
			});
			expect(host.enqueued).toEqual([
				{ name: "example:hello/sweep", payload: { n: 3 }, key: "b" },
			]);
			await jobs.enqueue("sweep", { n: 4 }, { key: "a" });
			expect(host.enqueued.map((job) => job.payload)).toEqual([
				{ n: 3 },
				{ n: 4 },
			]);
			expect(await jobs.cancel("sweep", { key: "unknown" })).toEqual({
				cancelled: 0,
			});
			await expect(jobs.cancel("missing", { key: "a" })).rejects.toThrow(
				'Job "missing" is not defined by example:hello',
			);
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's rate limit", () => {
	const database = useTestDatabase();
	it("counts requests per window on the testkit clock and resets when the window ends", async () => {
		const clock = new FakeClock("2026-01-05T09:00:30Z");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const hello = await load("example-hello");
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			clock,
		});
		try {
			expect(captured).toBeDefined();
			const rule = { key: "send", limit: 2, windowSeconds: 60 };
			expect(await captured?.rateLimit.consume(rule)).toMatchObject({
				allowed: true,
				count: 1,
				remaining: 1,
			});
			await captured?.rateLimit.consume(rule);
			const third = await captured?.rateLimit.consume(rule);
			expect(third).toMatchObject({ allowed: false, count: 3, remaining: 0 });
			expect(third?.retryAfterSeconds).toBe(30);
			clock.advance(Temporal.Duration.from({ seconds: 30 }));
			expect(await captured?.rateLimit.consume(rule)).toMatchObject({
				allowed: true,
				count: 1,
			});
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's cache", () => {
	const database = useTestDatabase();
	it("keeps a value until its topic is invalidated or its time to live ends, and never a failure", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const hello = await load("example-hello");
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			clock,
		});
		try {
			const { cache, db } = captured!;
			let loads = 0;
			const load = async () => ++loads;
			const read = () => cache.cached("n", load, { invalidatedBy: "numbers" });
			expect(await read()).toBe(1);
			expect(await read()).toBe(1);
			await cache.invalidate(db, "other");
			expect(await read()).toBe(1);
			await cache.invalidate(db, "numbers");
			expect(await read()).toBe(2);
			clock.advance(Temporal.Duration.from({ seconds: 30 }));
			expect(await read()).toBe(3);

			const slow = () =>
				cache.cached("slow", load, {
					invalidatedBy: ["numbers", "slow"],
					ttl: { minutes: 5 },
				});
			expect(await slow()).toBe(4);
			clock.advance(Temporal.Duration.from({ seconds: 60 }));
			expect(await slow()).toBe(4);

			const options = { invalidatedBy: "numbers" };
			const failing = async (): Promise<number> => {
				throw new Error("no database");
			};
			await expect(cache.cached("bad", failing, options)).rejects.toThrow(
				"no database",
			);
			expect(await cache.cached("bad", load, options)).toBe(5);
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's secrets, outgoing requests and group members", () => {
	const database = useTestDatabase();
	it("seals a value for one plugin and scope, finds the members of a group and sends requests", async () => {
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const hello = await load("example-hello");
		const host = await createTestHost({
			plugins: [{ ...hello, server }],
			database: databaseFromEnv((await database).env),
			users: [
				{ id: "u1", name: "Ana", email: "u1@example.org", locale: "en" },
				{ id: "u2", name: "Bo", email: "u2@example.org", locale: "en" },
			],
			userGroups: { u1: ["board"], u2: ["staff"] },
		});
		try {
			const sealed = captured!.secrets.seal("hunter2", "account:a1");
			expect(sealed).not.toContain("hunter2");
			expect(captured!.secrets.open(sealed, "account:a1")).toBe("hunter2");
			expect(() => captured!.secrets.open(sealed, "account:a2")).toThrow(
				"does not open",
			);
			await expect(captured!.users.withGroups(["board"])).resolves.toEqual([
				"u1",
			]);
			await expect(captured!.users.withGroups(["none"])).resolves.toEqual([]);
			await expect(
				captured!.http.fetch("http://127.0.0.1:1/", { timeoutMs: 500 }),
			).rejects.toThrow();
		} finally {
			await host.close();
		}
	});
});

describe("changing the protocols of the testkit", () => {
	const database = useTestDatabase();
	const TEXT =
		"---\ndate: 2026-02-01\n---\n\n## Opening\n\nHello.\n\n## Staff {internal}\n\nSecret.\n";

	async function start(declared?: PluginManifest["protocolAccess"]) {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const plugin = writer(hello, server);
		const clock = new FakeClock("2026-03-04T10:00:00Z");
		const host = await createTestHost({
			plugins: [
				declared === undefined
					? plugin
					: {
							...plugin,
							manifest: { ...plugin.manifest, protocolAccess: declared },
						},
			],
			database: databaseFromEnv((await database).env),
			clock,
			protocols: [
				{
					id: "p",
					publicText: "## Opening\n\nHello.\n",
					internalText: TEXT,
					attachments: [
						{ id: "f1", name: "plan.txt", access: "public" },
						{
							id: "f2",
							name: "Cost.pdf",
							access: "internal",
							mime: "application/pdf",
							content: new Uint8Array([1, 2]),
						},
					],
				},
				{ id: "w", publicText: "x", internalText: "x", status: "in-progress" },
			],
			protocolAccess: { internal: ["reader"], edit: ["editor"] },
		});
		return { host, ctx: captured! };
	}

	it("edits a text for an editor, whose public version leaves internal items out", async () => {
		const { host, ctx } = await start([]);
		try {
			const edit = (id: string) =>
				host.as({ kind: "user", id }, () =>
					ctx.protocols.edit({
						protocolId: "p",
						change: (draft) => {
							draft.addItem({ title: "Budget", after: "opening" });
						},
					}),
				);
			await expect(edit("reader")).rejects.toThrow("a write needs edit");
			await expect(edit("editor")).resolves.toEqual({ changed: true });
			await expect(
				host.as({ kind: "user", id: "editor" }, () =>
					ctx.protocols.edit({ protocolId: "p", change: () => {} }),
				),
			).resolves.toEqual({ changed: false });
			expect(await ctx.protocols.readText("p", { version: "public" })).toBe(
				"---\ndate: 2026-02-01\n---\n\n## Opening\n\nHello.\n\n## Budget\n\n",
			);
			expect(await ctx.protocols.readAgenda("p")).toEqual([
				{ position: 0, anchor: "opening", title: "Opening", internal: false },
				{ position: 1, anchor: "budget", title: "Budget", internal: false },
				{ position: 2, anchor: "internal-1", title: "", internal: true },
			]);
		} finally {
			await host.close();
		}
	});

	it("refuses a write at system level that the manifest does not declare", async () => {
		const { host, ctx } = await start([]);
		try {
			await expect(
				ctx.protocols.edit({ protocolId: "p", change: () => {} }),
			).rejects.toThrow('protocolAccess: ["edit"]');
			await expect(ctx.protocols.deletePlanned("planned-1")).rejects.toThrow(
				'protocolAccess: ["create"]',
			);
			await expect(ctx.protocols.unpublish("p")).rejects.toThrow(
				'protocolAccess: ["lifecycle"]',
			);
			await expect(ctx.attachments.remove("p", "f1")).rejects.toThrow(
				'protocolAccess: ["attachments"]',
			);
		} finally {
			await host.close();
		}
	});

	it("serves the attachments a reader may see, and changes them for an editor", async () => {
		const { host, ctx } = await start();
		const plan = {
			id: "f1",
			name: "plan.txt",
			access: "public",
			mime: "text/plain",
			size: 0,
		};
		const cost = {
			id: "f2",
			name: "Cost.pdf",
			access: "internal",
			mime: "application/pdf",
			size: 2,
		};
		const as = <T>(id: string, fn: () => T): T =>
			host.as({ kind: "user", id }, fn);
		const notes = (name: string, renameIfTaken?: boolean) => ({
			protocolId: "p",
			name,
			access: "public" as const,
			mime: "text/markdown",
			body: new Blob(["# No", "tes"]).stream(),
			...(renameIfTaken === undefined ? {} : { renameIfTaken }),
		});
		try {
			expect(await ctx.attachments.list("p")).toEqual([cost, plan]);
			expect(await as("other", () => ctx.attachments.list("p"))).toEqual([
				plan,
			]);
			expect(
				await host.as({ kind: "anonymous" }, () => ctx.attachments.list("p")),
			).toEqual([]);
			expect(
				await as("other", () => ctx.attachments.read("p", "f2")),
			).toBeUndefined();
			const { body, ...info } = (await as("reader", () =>
				ctx.attachments.read("p", "f2"),
			))!;
			expect(info).toEqual(cost);
			expect(await new Response(body).bytes()).toEqual(new Uint8Array([1, 2]));

			await expect(
				as("reader", () => ctx.attachments.add(notes("notes.md"))),
			).rejects.toThrow("a write needs edit");
			const added = await as("editor", () =>
				ctx.attachments.add(notes("notes.md")),
			);
			expect(added).toMatchObject({ name: "notes.md", size: 7 });
			await expect(ctx.attachments.add(notes("Notes.md"))).rejects.toThrow(
				"has a file Notes.md",
			);
			const names = [];
			for (const name of ["notes.md", "notes.md", "plain", "plain"]) {
				names.push((await ctx.attachments.add(notes(name, true))).name);
			}
			expect(names).toEqual(["notes-2.md", "notes-3.md", "plain", "plain-2"]);
			const read = await ctx.attachments.read("p", added.id);
			expect(await new Response(read!.body).text()).toBe("# Notes");

			expect(await ctx.attachments.remove("p", added.id)).toBe(true);
			expect(await ctx.attachments.remove("p", added.id)).toBe(false);
			expect(await ctx.attachments.read("p", added.id)).toBeUndefined();

			await ctx.attachments.add({
				...notes("raw.bin"),
				protocolId: "w",
				body: new Uint8Array([7]),
			});
			expect(await ctx.attachments.list("w")).toMatchObject([
				{ name: "raw.bin", size: 1 },
			]);
			await expect(
				ctx.attachments.add({ ...notes("x.md"), protocolId: "missing" }),
			).rejects.toThrow("There is no protocol missing");
		} finally {
			await host.close();
		}
	});

	it("keeps a plugin's files for the test, as a whole, as a stream and as a list", async () => {
		const { host, ctx } = await start();
		const encode = (text: string) => new TextEncoder().encode(text);
		try {
			await ctx.storage.put("b/2", encode("two"), { contentType: "text/csv" });
			await ctx.storage.put("b/1", encode("one"));
			await ctx.storage.put("a", encode("a"));
			expect(await ctx.storage.get("a")).toEqual(encode("a"));
			const { body, ...info } = (await ctx.storage.read("b/2"))!;
			expect(info).toEqual({ key: "b/2", size: 3, contentType: "text/csv" });
			expect(await new Response(body).text()).toBe("two");
			expect(await ctx.storage.read("none")).toBeUndefined();
			const keys = async (options?: Parameters<typeof ctx.storage.list>[0]) =>
				(await ctx.storage.list(options)).map(({ key }) => key);
			expect(await keys()).toEqual(["a", "b/1", "b/2"]);
			expect(await keys({ prefix: "b/", limit: 1 })).toEqual(["b/1"]);
			expect(await keys({ prefix: "b/", after: "b/1" })).toEqual(["b/2"]);
			await ctx.storage.delete("a");
			expect(await keys({ limit: 1 })).toEqual(["b/1"]);
		} finally {
			await host.close();
		}
	});

	it("creates a protocol from a text, moves it along its lifecycle and refuses a wrong move", async () => {
		const { host, ctx } = await start();
		try {
			const { protocolId } = await ctx.protocols.create({
				typeId: "t",
				date: Temporal.PlainDateTime.from("2026-05-06T18:30"),
				frontMatter: { place: "Hall", note: undefined },
				markdown: "## Imported\n",
			});
			expect(
				await ctx.protocols.readText(protocolId, { version: "public" }),
			).toBe(
				'---\ndate: 2026-05-06 18:30\nplace: "Hall"\n---\n\n## Imported\n',
			);
			const status = async (id: string) =>
				(await ctx.protocols.get(id))?.status;
			const move = (to: "in-progress" | "draft") =>
				ctx.protocols.changeStatus({ protocolId, to });
			await expect(move("draft")).rejects.toThrow(
				"is planned and cannot become draft",
			);
			await move("in-progress");
			await move("draft");
			await move("draft");
			await ctx.protocols.publish({ protocolId });
			expect(await ctx.protocols.get(protocolId)).toMatchObject({
				status: "published",
				publishedAt: Temporal.Instant.from("2026-03-04T10:00:00Z"),
			});
			await expect(
				ctx.protocols.edit({ protocolId, change: () => {} }),
			).rejects.toThrow("is published and cannot be changed");
			await expect(ctx.protocols.deletePlanned(protocolId)).resolves.toEqual({
				deleted: false,
			});
			await ctx.protocols.unpublish(protocolId);
			expect(await status(protocolId)).toBe("draft");
			expect(
				(await ctx.protocols.get(protocolId))?.publishedAt,
			).toBeUndefined();
			await expect(
				ctx.protocols.publish({ protocolId: "missing" }),
			).rejects.toThrow("is missing and cannot become published");
			await expect(
				ctx.protocols.edit({ protocolId: "missing", change: () => {} }),
			).rejects.toThrow("There is no protocol missing");
			expect(await status("w")).toBe("in-progress");
		} finally {
			await host.close();
		}
	});
});

describe("the testkit's rules", () => {
	const database = useTestDatabase();

	it("starts the rules that wait for a plugin's trigger, once per occasion", async () => {
		const hello = await load("example-hello");
		let captured: ServerContext | undefined;
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				captured = ctx;
			},
		}) as never;
		const trigger = "example:hello/greeted";
		const manifest = {
			...hello.manifest,
			ruleTriggers: [
				{
					id: trigger,
					label: hello.manifest.title,
					config: v.object({ times: v.optional(v.number(), 1) }),
				},
			],
		};
		const host = await createTestHost({
			database: databaseFromEnv((await database).env),
			plugins: [{ ...hello, manifest, server }],
			rules: [
				{ id: "first", trigger },
				{ id: "third", trigger, config: { times: 3 } },
				{ id: "other", trigger: "example:other/greeted" },
			],
		});
		const { rules } = captured!;
		try {
			const greeted = (key: string, count: number) =>
				rules.fire({
					trigger,
					protocolId: "p",
					key,
					matches: ({ times }) => count >= (times as number),
				});
			await greeted("anna", 1);
			await greeted("anna", 1);
			await greeted("ben", 3);
			expect(host.ruleStarts).toEqual([
				{ rule: "first", protocolId: "p", key: "anna" },
				{ rule: "first", protocolId: "p", key: "ben" },
				{ rule: "third", protocolId: "p", key: "ben" },
			]);
			await expect(
				rules.fire({
					trigger: "example:other/greeted",
					protocolId: "p",
					key: "k",
				}),
			).rejects.toThrow("declares no rule trigger");
		} finally {
			await host.close();
		}
	});

	it("runs the sample plugin's trigger: only for the word a rule names, and nothing without rules", async () => {
		const surface = await load("example-surface");
		const id = "example:surface" as PluginId;
		const trigger = "example:surface/note-taken";
		const start = async (rules?: TestRule[]) =>
			createTestHost({
				database: databaseFromEnv((await database).env),
				plugins: [surface],
				...(rules === undefined ? {} : { rules }),
			});
		const take = (host: TestHost) =>
			(
				host.exportsOf(id) as {
					noteTaken(
						protocol: string,
						note: string,
						text: string,
					): Promise<void>;
				}
			).noteTaken("p", "n1", "Bring the keys");
		const host = await start([
			{ id: "any", trigger },
			{ id: "keys", trigger, config: { word: "keys" } },
			{ id: "cake", trigger, config: { word: "cake" } },
		]);
		try {
			await take(host);
			expect(host.ruleStarts.map((entry) => entry.rule)).toEqual([
				"any",
				"keys",
			]);
		} finally {
			await host.close();
		}
		const without = await start();
		try {
			await take(without);
			expect(without.ruleStarts).toEqual([]);
		} finally {
			await without.close();
		}
	});

	it("tells a plugin the languages of the instance: English and German unless the test names others", async () => {
		const surface = await load("example-surface");
		const id = "example:surface" as PluginId;
		const previewIn = async (languages?: string[]) => {
			const host = await createTestHost({
				database: databaseFromEnv((await database).env),
				plugins: [surface],
				...(languages === undefined ? {} : { languages }),
			});
			try {
				await host
					.settingsOf(id)!
					.global.set(
						{ greetings: { de: "Hallo" } },
						{ actor: { kind: "plugin", id } },
					);
				return await host.action(id, "previewGreeting")!.def.handler(
					{
						typeId: "t",
						protocolId: "p",
						locale: "fr",
						config: { to: "Ada" },
					} as never,
					{ db: host.db(id), actor: { kind: "user", id: "u" } } as never,
				);
			} finally {
				await host.close();
			}
		};
		await expect(previewIn()).resolves.toMatchObject({ text: "Hallo Ada" });
		await expect(previewIn(["en", "fr"])).resolves.toEqual({
			notice: "plugin_example_surface_no_greeting",
		});
	});

	it("records what the sample plugin tells open pages, and asks it who may listen", async () => {
		const host = await createTestHost({
			database: databaseFromEnv((await database).env),
			plugins: [await load("example-surface")],
			permits: (actor) => actor.kind === "user" && actor.id === "u1",
		});
		try {
			const { live, routes } = host.surfaces("example:surface" as PluginId);
			const inbox = routes.find(({ path }) => path === "/inbox")!;
			const bytes = new TextEncoder().encode("Hello");
			const digest = await crypto.subtle.digest("SHA-256", bytes);
			const headers = new Headers({
				"x-signature": `sha256=${Buffer.from(digest).toString("hex")}`,
			});
			await inbox.route.handler(
				bytes as never,
				{ headers, query: new URLSearchParams("id=m1") } as never,
			);
			const topic = "example:surface/inbox";
			expect(host.liveChanges).toEqual([{ topic, params: {} }]);

			expect(live).toMatchObject([{ topic, public: false }]);
			const allow = (reader: ActorRef, params: unknown = {}) =>
				live[0]!.allow(params as never, reader);
			expect(await allow({ kind: "user", id: "u1" })).toBe(true);
			expect(await allow({ kind: "user", id: "u2" })).toBe(false);
			expect(await allow({ kind: "anonymous" })).toBe(false);
			expect(await allow({ kind: "user", id: "u1" }, "all")).toBe(false);
		} finally {
			await host.close();
		}
	});
});
