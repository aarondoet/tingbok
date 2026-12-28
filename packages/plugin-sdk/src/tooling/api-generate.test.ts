import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginManifest } from "../plugin/manifest.ts";
import {
	exportDeprecations,
	exportMembers,
	generateApiSnapshot,
	SNAPSHOT_COMPILER_OPTIONS,
	type SetupEntry,
	setupRegistrations,
	settingsDeprecations,
} from "./api-generate.ts";

// Most of these tests start the TypeScript compiler, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const message = Object.assign(() => "", { key: "m.title" });

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "plugin-api-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** Writes TypeScript sources and returns a program over them, with their paths. */
function programOf(files: Record<string, string>) {
	const paths = Object.entries(files).map(([name, text]) => {
		const path = join(dir, name);
		writeFileSync(path, text);
		return path;
	});
	return { paths, program: ts.createProgram(paths, SNAPSHOT_COMPILER_OPTIONS) };
}

const ID = "builtin:test" as const;

describe("setupRegistrations", () => {
	it("records the permission of each declared action and the events, and lets setup use the stubs", async () => {
		const entry: SetupEntry = {
			actions: { save: { input: v.string() } },
			setup(ctx) {
				ctx.logger.info("setting up");
				ctx.actions.define("save", {
					input: v.string(),
					permission: `${ID}.save` as never,
					handler: () => undefined,
				});
				ctx.events.define("saved", v.object({ id: v.string() }));
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: { save: `${ID}.save` },
			events: ["saved"],
		});
	});

	it("accepts a job that setup defines and enqueues (the queue does nothing while the API is read)", async () => {
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				ctx.jobs.define("sync", async () => undefined);
				await ctx.jobs.enqueue("sync", { all: true });
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: [],
		});
	});

	it("accepts a job that setup defines and cancels (the queue does nothing while the API is read)", async () => {
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				ctx.jobs.define("sync", async () => undefined);
				await ctx.jobs.cancel("sync", { key: "all" });
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: [],
		});
	});

	it("accepts an event that setup emits (nobody hears it while the API is read)", async () => {
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				const started = ctx.events.define("started", v.object({}));
				await started.emit(undefined as never, {});
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: ["started"],
		});
	});

	it("accepts a live topic that setup defines and uses (no page listens while the API is read)", async () => {
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				ctx.live.define("item", {
					params: v.object({ id: v.string() }),
					allow: () => true,
				});
				await ctx.live.notify(undefined as never, "item", { id: "a" });
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: [],
		});
	});

	it("accepts a setup that asks for a program, which need not be there while the API is read", async () => {
		const entry: SetupEntry = {
			actions: {},
			setup(ctx) {
				ctx.binaries.path("convert");
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: [],
		});
	});

	it("lets setup act for somebody else, as it can in the app", async () => {
		const seen: unknown[] = [];
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				const note = async () => void seen.push(ctx.actor());
				await note();
				await ctx.asUser("ada", note);
				await ctx.asAnonymous(note);
				await ctx.asSystem(note);
			},
		};
		await setupRegistrations(ID, "1.0.0", entry);
		expect(seen).toEqual([
			{ kind: "system" },
			{ kind: "user", id: "ada" },
			{ kind: "anonymous" },
			{ kind: "system" },
		]);
	});

	it("reports a setup that throws, naming the plugin", async () => {
		const entry: SetupEntry = {
			actions: {},
			setup() {
				throw new Error("boom");
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).rejects.toThrow(
			`${ID}: setup failed while its API was read: boom`,
		);
	});

	it("refuses a service that is not available while the API is read (the database)", async () => {
		const entry: SetupEntry = {
			actions: {},
			setup(ctx) {
				void ctx.db;
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).rejects.toThrow(
			"the database is not available while the API is read",
		);
	});

	it("reports a declared action that setup does not define", async () => {
		const entry: SetupEntry = {
			actions: { save: { input: v.string() }, load: { input: v.string() } },
			setup(ctx) {
				ctx.actions.define("save", {
					input: v.string(),
					permission: `${ID}.save` as never,
					handler: () => undefined,
				});
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).rejects.toThrow(
			`${ID}: setup does not define the declared action(s) load`,
		);
	});

	it("reports a registration that the host refuses (an invalid event name)", async () => {
		const entry: SetupEntry = {
			actions: {},
			setup(ctx) {
				ctx.events.define("Bad Name", v.string());
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).rejects.toThrow(
			/setup failed while its API was read/,
		);
	});

	it("gives the plugin stub access and locale and time zone answers", async () => {
		const entry: SetupEntry = {
			actions: {},
			async setup(ctx) {
				expect(ctx.plugins.get("builtin:other")).toBeUndefined();
				expect(ctx.plugins.version("builtin:other")).toBeUndefined();
				expect(ctx.plugins.satisfies("builtin:other", "*")).toBe(false);
				ctx.plugins.extend("builtin:other", () => {
					throw new Error("There is nothing to register with");
				});
				expect(await ctx.auth.localeOf("user")).toBe("en");
				expect(await ctx.time.getTimezone()).toBe("UTC");
				expect(ctx.languages()).toEqual(["en"]);
			},
		};
		await expect(setupRegistrations(ID, "1.0.0", entry)).resolves.toEqual({
			actions: {},
			events: [],
		});
	});
});

describe("exportDeprecations", () => {
	it("names the members marked @deprecated, also through a shorthand or identifier property", () => {
		const { paths, program } = programOf({
			"entry.ts": `
/** @deprecated use hello */
export const oldGreet = (name: string): string => name;
export const hello = (name: string): string => name;
/** @deprecated */
const inline = (n: number) => n;
const plainValue = 1;
export default { setup: () => ({ oldGreet, hello, inline, renamed: oldGreet, plain: plainValue }) };
`,
		});
		expect(exportDeprecations(program, paths[0]!)).toEqual([
			"oldGreet",
			"inline",
			"renamed",
		]);
	});

	it("follows a member imported from another module", () => {
		const { paths, program } = programOf({
			"lib.ts": "/** @deprecated */\nexport const old = 1 as number;",
			"entry.ts":
				"import { old } from './lib.ts';\nexport default { setup: () => ({ old }) };",
		});
		expect(exportDeprecations(program, paths[1]!)).toEqual(["old"]);
	});

	it("names a member that its declared return type marks as deprecated", () => {
		const { paths, program } = programOf({
			"typed.ts":
				"interface Api {\n\t/** @deprecated */\n\told: (n: string) => string;\n\tfresh: () => void;\n}\nexport default { setup: (): Api => ({ old: (n: string) => n, fresh: () => undefined }) };",
		});
		expect(exportDeprecations(program, paths[0]!)).toEqual(["old"]);
	});

	it("names nothing for a member a mapped type declares without a declaration", () => {
		const { paths, program } = programOf({
			"mapped.ts":
				'export default { setup: () => ({} as Record<"a", number>) };',
		});
		expect(exportDeprecations(program, paths[0]!)).toEqual([]);
	});

	it("names nothing for members that are not deprecated, or for a value", () => {
		const { paths, program } = programOf({
			"entry.ts": "export default { setup: () => ({ a: 1 as number }) };",
			"value.ts": "export default { setup: () => 2 as number };",
		});
		expect(exportDeprecations(program, paths[0]!)).toEqual([]);
		expect(exportDeprecations(program, paths[1]!)).toEqual([]);
	});
});

describe("exportMembers", () => {
	it("reads each property of the returned exports with its type", async () => {
		const { paths, program } = programOf({
			"entry.ts":
				"export default { setup: () => ({ greet: (name: string): string => name, count: 1 as number }) };",
		});
		const members = exportMembers(program, paths[0]!);
		expect(members).toEqual({
			count: "number",
			greet: "(name: string) => string",
		});
	});

	it("unwraps a promise and drops void and undefined from a union", async () => {
		const { paths, program } = programOf({
			"async.ts":
				"export default { setup: async () => ({ later: 'x' as string }) };",
			"union.ts":
				"export default { setup: (n: number) => (n > 0 ? { pick: 'a' as string } : undefined) };",
		});
		expect(exportMembers(program, paths[0]!)).toEqual({ later: "string" });
		expect(exportMembers(program, paths[1]!)).toEqual({ pick: "string" });
	});

	it("reads the API a per-caller export builds, not the factory", () => {
		const { paths, program } = programOf({
			"caller.ts": `
declare const CALLER_EXPORTS: unique symbol;
export default {
	setup: (): { readonly [CALLER_EXPORTS]: (caller: string) => { greet: () => string } } => ({
		[CALLER_EXPORTS]: (caller: string) => ({ greet: () => caller }),
	}),
};`,
		});
		expect(exportMembers(program, paths[0]!)).toEqual({
			greet: "() => string",
		});
	});

	it("reads a generic return type as a value", () => {
		const { paths, program } = programOf({
			"generic.ts": "export default { setup: <T,>(value: T) => value };",
		});
		expect(exportMembers(program, paths[0]!)).toEqual({
			"(value)": "Awaited<T>",
		});
	});

	it("has no members for a setup that returns nothing", () => {
		const { paths, program } = programOf({
			"void.ts": "export default { setup: (): void => {} };",
		});
		expect(exportMembers(program, paths[0]!)).toEqual({});
	});

	// Compiles the SDK's own sources, which takes longer than the default limit beside the other tests.
	it("has no members for a server entry that returns nothing, also when another plugin declares its exports", () => {
		const sdk = join(import.meta.dirname, "../plugin");
		const { paths, program } = programOf({
			"none.ts": `
import { defineServer } from "${sdk}/define.ts";
declare module "${sdk}/exports.ts" {
	interface PluginExports {
		"builtin:other": { theirs(): string };
	}
}
export default defineServer({ manifest: {}, actions: {}, setup: () => {} });`,
		});
		expect(exportMembers(program, paths[0]!)).toEqual({});
	});

	it("records a value that is not an object as one member", () => {
		const { paths, program } = programOf({
			"never.ts":
				"export default { setup: (): never => { throw new Error('none'); } };",
		});
		expect(exportMembers(program, paths[0]!)).toEqual({ "(value)": "never" });
	});

	it("refuses a file without a default export, a default export without setup, and a setup that is not a function", () => {
		const { paths, program } = programOf({
			"named.ts": "export const setup = () => undefined;",
			"nosetup.ts": "export default { other: 1 };",
			"notfunction.ts": "export default { setup: 1 };",
		});
		expect(() => exportMembers(program, paths[0]!)).toThrow(
			/has no default export/,
		);
		expect(() => exportMembers(program, paths[1]!)).toThrow(/has no setup/);
		expect(() => exportMembers(program, paths[2]!)).toThrow(
			/has no setup function/,
		);
	});

	it("refuses a file that is not part of the program", () => {
		const { program } = programOf({ "one.ts": "export default {};" });
		expect(() => exportMembers(program, join(dir, "missing.ts"))).toThrow(
			/is not part of the program/,
		);
	});
});

describe("generateApiSnapshot", () => {
	const manifest = {
		id: ID,
		version: "1.4.0",
		apiVersion: "^1.0.0",
		title: message,
		description: message,
		permissions: [
			{
				id: `${ID}.save`,
				scope: "global",
				label: message,
				impliedBy: [`core:admin`],
			},
		],
		hookPoints: [{ name: "saved", description: message }],
		settings: { global: v.object({ limit: v.number() }) },
	} as unknown as PluginManifest;

	it("describes the exports, actions, events, permissions, hook points and settings", async () => {
		const { paths, program } = programOf({
			"server.ts":
				"export default { setup: () => ({ greet: (n: string) => n }) };",
			"client.ts": "export default { setup: () => ({ Picker: 1 as number }) };",
		});
		const snapshot = await generateApiSnapshot({
			manifest,
			server: {
				file: paths[0]!,
				entry: {
					actions: { save: { input: v.string() } },
					setup(ctx) {
						ctx.actions.define("save", {
							input: v.string(),
							permission: `${ID}.save` as never,
							handler: () => undefined,
						});
						ctx.events.define("saved", v.string());
					},
				},
			},
			client: { file: paths[1]! },
			program,
		});
		expect(snapshot.id).toBe(ID);
		expect(snapshot.version).toBe("1.4.0");
		expect(snapshot.api).toMatchObject({
			exports: {
				server: { greet: "(n: string) => string" },
				client: { Picker: "number" },
			},
			actions: { save: `${ID}.save` },
			events: { saved: "event" },
			permissions: {
				[`${ID}.save`]: { scope: "global", impliedBy: ["core:admin"] },
			},
			hookPoints: { saved: {} },
			settings: { global: { schema: "object" } },
			frontmatter: {},
			syntax: {},
		});
	});

	it("lists the deprecated exports of both entries, and omits the list when there are none", async () => {
		const { paths, program } = programOf({
			"server.ts":
				"/** @deprecated */\nconst old = (n: string) => n;\nexport default { setup: () => ({ old, greet: (n: string) => n }) };",
			"client.ts":
				"/** @deprecated */\nconst Picker = 1 as number;\nexport default { setup: () => ({ Picker }) };",
			"plain.ts": "export default { setup: () => ({ n: 1 as number }) };",
		});
		const snapshot = await generateApiSnapshot({
			manifest,
			server: {
				file: paths[0]!,
				entry: { actions: {}, setup: () => undefined },
			},
			client: { file: paths[1]! },
			program,
		});
		expect(snapshot.deprecated).toEqual([
			"exports.client.Picker",
			"exports.server.old",
		]);
		const plain = await generateApiSnapshot({
			manifest,
			client: { file: paths[2]! },
			program,
		});
		expect(plain).not.toHaveProperty("deprecated");
		const serverOnly = await generateApiSnapshot({
			manifest,
			server: {
				file: paths[0]!,
				entry: { actions: {}, setup: () => undefined },
			},
			program,
		});
		expect(serverOnly.deprecated).toEqual(["exports.server.old"]);
	});

	it("has empty sections for a plugin without server or client entries", async () => {
		const { program } = programOf({ "none.ts": "export default {};" });
		const snapshot = await generateApiSnapshot({
			manifest: { id: ID, version: "0.1.0" } as unknown as PluginManifest,
			program,
		});
		expect(snapshot.api).toEqual({
			exports: { server: {}, client: {} },
			actions: {},
			events: {},
			permissions: {},
			frontmatter: {},
			hookPoints: {},
			slots: {},
			components: {},
			ruleActions: {},
			ruleTriggers: {},
			syntax: {},
			settings: {},
		});
	});

	it("records frontmatter and syntax when the manifest declares them", async () => {
		const { program } = programOf({ "none.ts": "export default {};" });
		const snapshot = await generateApiSnapshot({
			manifest: {
				id: ID,
				version: "0.1.0",
				frontmatter: { owner: v.string() },
				syntax: { blocks: [{ name: "vote" }] },
			} as unknown as PluginManifest,
			program,
		});
		expect(snapshot.api).toMatchObject({
			frontmatter: { owner: { schema: "string" } },
			syntax: { blocks: [{ name: "vote" }] },
		});
	});

	it.each(["ruleActions", "ruleTriggers"] as const)(
		"records the %s by id, with their config schema and without their labels",
		async (part) => {
			const { program } = programOf({ "none.ts": "export default {};" });
			const snapshot = await generateApiSnapshot({
				manifest: {
					id: ID,
					version: "0.1.0",
					[part]: [
						{
							id: `${ID}/notify`,
							label: message,
							config: v.object({ days: v.number() }),
						},
					],
				} as unknown as PluginManifest,
				program,
			});
			expect(snapshot.api[part]).toEqual({
				[`${ID}/notify`]: {
					config: { schema: "object", entries: { days: { schema: "number" } } },
				},
			});
		},
	);
});

describe("deprecated manifest parts", () => {
	const deprecatedManifest = {
		id: ID,
		version: "1.4.0",
		apiVersion: "^1.0.0",
		title: message,
		description: message,
		hookPoints: [
			{ name: "sent", modes: ["after"], deprecated: true },
			{ name: "kept", modes: ["before"] },
		],
		slots: [{ name: "entry.actions", deprecated: true }, { name: "entry.end" }],
		components: [{ name: "EntryRow" }],
		permissions: [
			{ id: `${ID}.save`, scope: "global", label: message, deprecated: true },
			{ id: `${ID}.open`, scope: "global", label: message },
		],
		settings: {
			global: v.object({
				label: v.string(),
				old: v.optional(v.pipe(v.string(), v.metadata({ deprecated: true }))),
				secret: v.pipe(v.string(), v.metadata({ secret: true })),
			}),
			meetingType: v.string(),
		},
	} as unknown as PluginManifest;

	it("lists the deprecated hook point, permission and settings key, and keeps the marks out of api", async () => {
		const { program } = programOf({
			"plain.ts": "export default { setup: () => ({ n: 1 as number }) };",
		});
		const snapshot = await generateApiSnapshot({
			manifest: deprecatedManifest,
			program,
		});
		expect(snapshot.deprecated).toEqual([
			"hookPoints.sent",
			`permissions.${ID}.save`,
			"settings.global.entries.old",
			"slots.entry.actions",
		]);
		expect(snapshot.api.slots).toEqual({
			"entry.actions": { name: "entry.actions" },
			"entry.end": { name: "entry.end" },
		});
		expect(snapshot.api.components).toEqual({ EntryRow: { name: "EntryRow" } });
		expect(JSON.stringify(snapshot.api)).not.toContain('"deprecated"');
		expect(snapshot.api.hookPoints).toHaveProperty("sent");
		expect(snapshot.api.settings).toHaveProperty("global");
	});

	it("finds a settings key marked on the schema it wraps, and none in a scope that is not an object", () => {
		expect(
			settingsDeprecations({
				global: v.object({
					wrapped: v.optional(
						v.optional(v.pipe(v.string(), v.metadata({ deprecated: true }))),
					),
				}),
				user: v.string(),
			}),
		).toEqual(["settings.global.entries.wrapped"]);
		expect(settingsDeprecations(undefined)).toEqual([]);
	});
});
