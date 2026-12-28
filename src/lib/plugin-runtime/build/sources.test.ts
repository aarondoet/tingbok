import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	loadPluginFolders,
	messageSources,
	pluginEntries,
	SAMPLE_PLUGIN,
	ROADMAP_PLUGINS,
	SURFACE_PLUGIN,
	TEST_PACKS,
	TEST_TRANSLATIONS,
} from "./sources.ts";

/** A repository root with a plugin folder `folder` naming `id`; returns the root. */
function repo(folder: string, id: string, { migrations = false } = {}) {
	const root = mkdtempSync(join(tmpdir(), "plugin-sources-"));
	const dir = join(root, folder);
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({ tingbokPlugin: { id, manifest: "./manifest.ts" } }),
	);
	writeFileSync(join(dir, "manifest.ts"), "");
	if (migrations) mkdirSync(join(dir, "drizzle"));
	return root;
}

describe("pluginEntries", () => {
	it("returns the configured plugins", () => {
		expect(pluginEntries(["a", "b"], {})).toEqual(["a", "b"]);
	});

	it("adds the test-only plugins and the language packs in test builds only", () => {
		expect(pluginEntries(["a"], { TINGBOK_TEST_ROUTES: "1" })).toEqual([
			"a",
			SAMPLE_PLUGIN,
			...TEST_PACKS,
			SURFACE_PLUGIN,
			...ROADMAP_PLUGINS,
		]);
		expect(pluginEntries(["a"], { TINGBOK_TEST_ROUTES: "0" })).toEqual(["a"]);
	});
});

describe("loadPluginFolders", () => {
	it("loads a folder entry with its conventional folders", () => {
		const root = repo("plugins/todos", "builtin:todos", { migrations: true });
		const [folder] = loadPluginFolders(root, ["plugins/todos"]);
		expect(folder).toMatchObject({
			id: "builtin:todos",
			dir: join(root, "plugins/todos"),
			manifest: join(root, "plugins/todos/manifest.ts"),
			messagesDir: join(root, "plugins/todos/messages"),
			translationsDir: join(root, "plugins/todos/translations"),
			migrationsDir: join(root, "plugins/todos/drizzle"),
		});
	});

	it("has no migrations folder when the plugin has none", () => {
		const root = repo("plugins/notes", "builtin:notes");
		const [folder] = loadPluginFolders(root, ["plugins/notes"]);
		expect(folder!.migrationsDir).toBeUndefined();
	});

	it("resolves an npm package entry through node_modules", () => {
		const root = mkdtempSync(join(tmpdir(), "plugin-npm-"));
		const dir = join(root, "node_modules", "tingbok-fake");
		mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				name: "tingbok-fake",
				tingbokPlugin: { id: "acme:fake", manifest: "./manifest.ts" },
			}),
		);
		writeFileSync(join(dir, "manifest.ts"), "");
		const [folder] = loadPluginFolders(root, ["tingbok-fake"]);
		expect(folder!.dir).toBe(dir);
		expect(folder!.id).toBe("acme:fake");
	});
});

describe("messageSources", () => {
	const folders = loadPluginFolders(repo("plugins/a", "builtin:a"), []);

	it("numbers the plugins from 1 with their prefixes and folders", () => {
		const root = repo("plugins/a", "builtin:a");
		const loaded = loadPluginFolders(root, ["plugins/a"]);
		expect(messageSources(loaded, {})).toEqual([
			{
				id: 1,
				prefix: "plugin_builtin_a_",
				messages: join(root, "plugins/a/messages"),
				translations: join(root, "plugins/a/translations"),
			},
		]);
		expect(folders).toEqual([]);
	});

	it("adds the French translation of core after the plugins in test builds", () => {
		const root = repo("plugins/a", "builtin:a");
		const loaded = loadPluginFolders(root, ["plugins/a"]);
		expect(messageSources(loaded, { TINGBOK_TEST_ROUTES: "1" }).at(-1)).toEqual({
			id: 2,
			translations: TEST_TRANSLATIONS,
		});
	});
});
