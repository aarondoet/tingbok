import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { PluginFolder } from "./sources.ts";
import { classifyChange, developmentFolders } from "./development.ts";

const root = "/repo/host";

const folder = (
	overrides: Partial<PluginFolder> = {},
): PluginFolder => ({
	dir: "/plugins/budget",
	id: "fixture:budget",
	manifest: "/plugins/budget/manifest.ts",
	server: "/plugins/budget/server.ts",
	client: "/plugins/budget/client.ts",
	messagesDir: "/plugins/budget/messages",
	translationsDir: "/plugins/budget/translations",
	migrationsDir: undefined,
	...overrides,
});

describe("the plugins of plugins.local.ts", () => {
	it("resolves path: entries against the host root, relative or absolute", () => {
		expect(
			developmentFolders(root, [
				{ path: "../budget" },
				{ path: "/opt/printer/ipp" },
			]),
		).toEqual([resolve("/repo/budget"), "/opt/printer/ipp"]);
	});

	it("names a git reference or an npm package as not loaded from plugins.local.ts", () => {
		expect(() =>
			developmentFolders(root, [{ git: "github.com/org/budget", ref: "v1.0.0" }]),
		).toThrow(
			"plugins.local.ts: github.com/org/budget@v1.0.0: plugins.local.ts loads only path: entries",
		);
		expect(() => developmentFolders(root, [{ npm: "tingbok-budget" }])).toThrow(
			"plugins.local.ts loads only path: entries",
		);
	});

	it("reports a malformed path entry through the specifier parser", () => {
		expect(() => developmentFolders(root, [{ path: "" }])).toThrow(
			/path: needs a folder/,
		);
	});

	it("returns no folders for an empty list", () => {
		expect(developmentFolders(root, [])).toEqual([]);
	});
});

describe("what a changed file of a plugin means", () => {
	const f = folder();

	it("regenerates for the manifest, the package file and the messages", () => {
		expect(classifyChange(f.manifest, f)).toBe("regenerate");
		expect(classifyChange("/plugins/budget/package.json", f)).toBe("regenerate");
		expect(classifyChange("/plugins/budget/messages/en.json", f)).toBe(
			"regenerate",
		);
		expect(classifyChange("/plugins/budget/translations/de.json", f)).toBe(
			"regenerate",
		);
	});

	it("reloads the server for the server entry", () => {
		expect(classifyChange(f.server!, f)).toBe("server");
	});

	it("leaves client code, components and migrations to Vite and the migration step", () => {
		expect(classifyChange("/plugins/budget/client.ts", f)).toBe("other");
		expect(classifyChange("/plugins/budget/Panel.svelte", f)).toBe("other");
		expect(classifyChange("/plugins/budget/drizzle/0001/migration.sql", f)).toBe(
			"other",
		);
	});

	it("does not mistake a sibling folder with a shared prefix for the messages", () => {
		expect(classifyChange("/plugins/budget/messages-old/en.json", f)).toBe(
			"other",
		);
	});

	it("treats a folder without a server entry as having none to reload", () => {
		const bare = folder({ server: undefined });
		expect(classifyChange("/plugins/budget/server.ts", bare)).toBe("other");
	});
});
