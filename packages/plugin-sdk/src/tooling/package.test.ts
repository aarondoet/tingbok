import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readPluginPackage } from "./package.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "plugin-package-"));

/** A plugin folder with the given package.json, and manifest.ts unless told otherwise. */
function folder(
	field: unknown,
	{ manifest = true }: { manifest?: boolean } = {},
) {
	const dir = scratch();
	writeFileSync(
		join(dir, "package.json"),
		typeof field === "string"
			? field
			: JSON.stringify({ name: "p", tingbokPlugin: field }),
	);
	if (manifest) writeFileSync(join(dir, "manifest.ts"), "");
	return dir;
}

describe("readPluginPackage", () => {
	it("reads the id and the absolute entry files", () => {
		const dir = folder({
			id: "builtin:todos",
			manifest: "./manifest.ts",
			server: "./manifest.ts",
		});
		writeFileSync(join(dir, "server.ts"), "");
		expect(readPluginPackage(dir)).toEqual({
			dir,
			id: "builtin:todos",
			manifest: join(dir, "manifest.ts"),
			server: join(dir, "manifest.ts"),
			client: undefined,
		});
	});

	it("reads the programs the plugin needs, and says where a wrong one is", () => {
		const tool = {
			"linux-x64": {
				url: "https://example.org/tool.tar.gz",
				sha256: "0".repeat(64),
				file: "tool",
			},
		};
		const field = { id: "a:b", manifest: "./manifest.ts" };
		expect(
			readPluginPackage(folder({ ...field, binaries: { tool } })).binaries,
		).toEqual({ tool });
		expect(() =>
			readPluginPackage(folder({ ...field, binaries: { tool: {} } })),
		).toThrow(/package\.json: tingbokPlugin\.binaries\.tool must name/);
	});

	it("rejects an unreadable package.json", () => {
		const dir = folder("{ not json");
		expect(() => readPluginPackage(dir)).toThrow(/is not readable JSON/);
	});

	it("rejects a package without the tingbokPlugin field", () => {
		const dir = folder(undefined);
		expect(() => readPluginPackage(dir)).toThrow(/has no tingbokPlugin field/);
		const nullJson = folder("null");
		expect(() => readPluginPackage(nullJson)).toThrow(
			/has no tingbokPlugin field/,
		);
	});

	it("rejects an invalid id", () => {
		const dir = folder({ id: "Not An Id", manifest: "./manifest.ts" });
		expect(() => readPluginPackage(dir)).toThrow(/is not a plugin id/);
	});

	it("requires a manifest path and checks that it exists", () => {
		expect(() => readPluginPackage(folder({ id: "a:b" }))).toThrow(
			/tingbokPlugin.manifest is missing/,
		);
		expect(() => readPluginPackage(folder({ id: "a:b", manifest: 3 }))).toThrow(
			/tingbokPlugin.manifest must be a file path/,
		);
		expect(() =>
			readPluginPackage(folder({ id: "a:b", manifest: "" })),
		).toThrow(/tingbokPlugin.manifest must be a file path/);
		expect(() =>
			readPluginPackage(
				folder({ id: "a:b", manifest: "./missing.ts" }, { manifest: false }),
			),
		).toThrow(/names \.\/missing\.ts, which does not exist/);
	});

	it("rejects an optional entry that is not a path", () => {
		const dir = folder({ id: "a:b", manifest: "./manifest.ts", client: 7 });
		expect(() => readPluginPackage(dir)).toThrow(
			/tingbokPlugin.client must be a file path/,
		);
	});
});

describe("folder helpers", () => {
	it("exposes the conventional folder names", async () => {
		const { PLUGIN_FOLDERS } = await import("./package.ts");
		expect(PLUGIN_FOLDERS).toEqual({
			messages: "messages",
			translations: "translations",
			migrations: "drizzle",
		});
	});
});
