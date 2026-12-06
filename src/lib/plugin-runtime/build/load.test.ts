import { describe, expect, it } from "vitest";
import type { PluginFolder } from "./sources.ts";
import { loadManifests, PluginBuildError } from "./load.ts";

const message = (key: string) => Object.assign(() => key, { key });
const manifest = (id: string, version = "1.0.0") => ({
	id,
	version,
	apiVersion: "^1.0.0",
	title: message("title"),
	description: message("description"),
});
const folder = (id: string): PluginFolder => ({
	dir: `/repo/${id}`,
	id: id as `${string}:${string}`,
	manifest: `/repo/${id}/manifest.ts`,
	messagesDir: "",
	translationsDir: "",
	migrationsDir: undefined,
});

describe("loadManifests", () => {
	it("imports each manifest through the importer and returns the loaded plugins", async () => {
		const imported: string[] = [];
		const loaded = await loadManifests([folder("builtin:a")], async (file) => {
			imported.push(file);
			return { default: manifest("builtin:a") };
		});
		expect(imported).toEqual(["/repo/builtin:a/manifest.ts"]);
		expect(loaded).toEqual([expect.objectContaining({ id: "builtin:a" })]);
		expect(loaded[0]!.definition.id).toBe("builtin:a");
	});

	it("reports a module without a default manifest", async () => {
		await expect(
			loadManifests([folder("builtin:a")], async () => undefined),
		).rejects.toThrow("builtin:a: the manifest must default-export a plugin manifest");
		await expect(
			loadManifests([folder("builtin:a")], async () => ({ default: "x" })),
		).rejects.toBeInstanceOf(PluginBuildError);
	});

	it("throws a PluginBuildError with every validation problem", async () => {
		const error = await loadManifests([folder("builtin:a")], async () => ({
			default: manifest("builtin:b"),
		})).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(PluginBuildError);
		expect((error as PluginBuildError).issues).toEqual([
			`builtin:a: the manifest's id "builtin:b" does not match tingbokPlugin.id "builtin:a"`,
		]);
		expect((error as Error).message).toMatch(/^Invalid plugins:\n/);
	});
});
