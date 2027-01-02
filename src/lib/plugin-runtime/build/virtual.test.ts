import { describe, expect, it } from "vitest";
import type { PluginManifest } from "@tingbok/plugin-sdk";
import type { LoadedPlugin } from "./validate.ts";
import { virtualPluginModules } from "./virtual.ts";

const plugin = (id: string, extra: Partial<LoadedPlugin> = {}): LoadedPlugin => ({
	id: id as `${string}:${string}`,
	dir: `/repo/${id}`,
	manifest: `/repo/${id}/manifest.ts`,
	messagesDir: "",
	translationsDir: "",
	migrationsDir: undefined,
	docs: [],
	...extra,
	definition: {} as PluginManifest,
} as LoadedPlugin);

describe("virtualPluginModules", () => {
	it("generates the manifests, entries and migrations of the plugins", () => {
		const modules = virtualPluginModules([
			plugin("builtin:a", {
				server: "/repo/a/server.ts",
				client: "/repo/a/client.ts",
				migrationsDir: "/repo/a/drizzle",
			}),
			plugin("builtin:b"),
		]);
		expect(modules.manifests).toBe(
			'import p0 from "/repo/builtin:a/manifest.ts";\nimport p1 from "/repo/builtin:b/manifest.ts";\n' +
				'export const manifests = [\n\t{ id: "builtin:a", sourceId: 1, manifest: p0 },\n\t{ id: "builtin:b", sourceId: 2, manifest: p1 },\n];\n',
		);
		expect(modules.server).toBe(
			'import p0 from "/repo/a/server.ts";\nexport const servers = {\n\t"builtin:a": p0,\n};\n',
		);
		expect(modules.client).toBe(
			'import p0 from "/repo/a/client.ts";\nexport const clients = {\n\t"builtin:a": p0,\n};\n',
		);
		expect(modules.migrations).toBe(
			'export const migrations = [\n\t{ id: "builtin:a", folder: "/repo/a/drizzle" },\n];\n',
		);
		expect(modules.messages).toBe(
			'import { m as q0 } from "/repo/builtin:a/i18n.gen.js";\n' +
				'import { m as q1 } from "/repo/builtin:b/i18n.gen.js";\n' +
				'export const messages = {\n' +
				'\t"builtin:a": { prefix: "plugin_builtin_a_", messages: q0 },\n' +
				'\t"builtin:b": { prefix: "plugin_builtin_b_", messages: q1 },\n};\n',
		);
	});

	it("gives the browser only the plain data of the manifests", () => {
		const loaded = plugin("acme:a");
		loaded.definition = {
			id: "acme:a",
			version: "1.2.0",
			title: () => "Title",
			dependencies: { optional: { "builtin:b": "^1.0.0" } },
			slots: [{ name: "card", description: "Below the card" }],
			settings: { global: {} },
		} as unknown as PluginManifest;
		const { summaries } = virtualPluginModules([loaded, plugin("acme:b")]);
		expect(summaries).toMatch(/^export const summaries = \[[\s\S]*\];\n$/);
		expect(
			JSON.parse(summaries.slice("export const summaries = ".length, -2)),
		).toEqual([
			{
				id: "acme:a",
				version: "1.2.0",
				dependencies: { optional: { "builtin:b": "^1.0.0" } },
				slots: [{ name: "card" }],
			},
			{ id: "acme:b" },
		]);
	});

	it("names the copies in the build output for a build, relative to the application's root", () => {
		const modules = virtualPluginModules(
			[plugin("builtin:a", { migrationsDir: "/repo/a/drizzle" }), plugin("builtin:b")],
			{ inBuild: true },
		);
		expect(modules.migrations).toBe(
			'export const migrations = [\n\t{ id: "builtin:a", folder: "build/plugin-migrations/builtin/a" },\n];\n',
		);
	});

	it("names the programs of the plugins, in a build the copies in its output", () => {
		const binaries = [{ id: "acme:a", name: "tool", path: "/cache/tool" }];
		expect(virtualPluginModules([], { binaries }).binaries).toBe(
			'export const binaries = [\n\t{ id: "acme:a", name: "tool", path: "/cache/tool" },\n];\n',
		);
		expect(
			virtualPluginModules([], { binaries, inBuild: true }).binaries,
		).toContain('path: "build/plugin-binaries/acme/a/tool"');
	});

	it("imports the text of every page of the plugins' guides", () => {
		const modules = virtualPluginModules([
			plugin("builtin:a", {
				docs: [
					{ locale: "de", page: "a", file: "/repo/a/docs/de/a.md" },
					{ locale: "en", page: "a", file: "/repo/a/docs/en/a.md" },
				],
			}),
			plugin("builtin:b"),
		]);
		expect(modules.docs).toBe(
			'import t0 from "/repo/a/docs/de/a.md?raw";\nimport t1 from "/repo/a/docs/en/a.md?raw";\n' +
				"export const docs = [\n" +
				'\t{ plugin: "builtin:a", locale: "de", page: "a", text: t0 },\n' +
				'\t{ plugin: "builtin:a", locale: "en", page: "a", text: t1 },\n];\n',
		);
	});

	it("generates empty modules without plugins", () => {
		const modules = virtualPluginModules([]);
		expect(modules.manifests).toBe("export const manifests = [\n];\n");
		expect(modules.server).toBe("export const servers = {\n};\n");
		expect(modules.client).toBe("export const clients = {\n};\n");
		expect(modules.migrations).toBe("export const migrations = [\n];\n");
		expect(modules.binaries).toBe("export const binaries = [\n];\n");
		expect(modules.docs).toBe("export const docs = [\n];\n");
	});
});
