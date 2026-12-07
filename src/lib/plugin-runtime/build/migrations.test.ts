import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginId } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	copyMigrations,
	migrationFolderOf,
	PLUGIN_MIGRATIONS_DIR,
} from "./migrations.ts";
import type { PluginFolder } from "./sources.ts";

const folder = (id: string, migrationsDir: string | undefined): PluginFolder =>
	({
		id: id as PluginId,
		dir: "/unused",
		manifest: "/unused/manifest.ts",
		migrationsDir,
		messagesDir: "",
		translationsDir: "",
	}) as unknown as PluginFolder;

describe("the migrations folder of a plugin in the build", () => {
	it("is named by the namespace and the name of the plugin, relative to the root", () => {
		expect(migrationFolderOf("fixture:sample")).toBe(
			join(PLUGIN_MIGRATIONS_DIR, "fixture", "sample"),
		);
	});
});

describe("copyMigrations", () => {
	it("copies the migrations of the plugins that have them, and removes an earlier copy", () => {
		const root = mkdtempSync(join(tmpdir(), "tingbok-migrations-"));
		const source = join(root, "source");
		mkdirSync(source, { recursive: true });
		writeFileSync(join(source, "0.sql"), "SELECT 1;");
		const stale = join(root, PLUGIN_MIGRATIONS_DIR, "old", "gone");
		mkdirSync(stale, { recursive: true });

		copyMigrations(
			[folder("fixture:sample", source), folder("fixture:none", undefined)],
			root,
		);

		const copied = join(root, migrationFolderOf("fixture:sample"), "0.sql");
		expect(readFileSync(copied, "utf8")).toBe("SELECT 1;");
		expect(existsSync(join(root, PLUGIN_MIGRATIONS_DIR, "fixture", "none"))).toBe(false);
		expect(existsSync(stale)).toBe(false);
	});
});
