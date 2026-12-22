import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LoadedPlugin } from "./validate.ts";
import {
	PLUGIN_ENV_MODULE,
	pluginEnvDeclarations,
	pluginEnvSource,
	writePluginEnv,
} from "./env.ts";

/** A loaded plugin with only what the environment declarations read. */
const loaded = (id: string, env?: LoadedPlugin["definition"]["env"]) =>
	({ id, definition: { id, env } }) as unknown as LoadedPlugin;

describe("plugin environment declarations", () => {
	it("lists every declared variable with its plugin, in plugin order", () => {
		expect(
			pluginEnvDeclarations([
				loaded("builtin:printer", { PRINTER_ALLOW_PRIVATE: { kind: "outbound" } }),
				loaded("builtin:mail"),
				loaded("myorg:budget", {
					MYORG_BUDGET_TOKEN: { kind: "text", secret: true },
					MYORG_BUDGET_LABEL: { kind: "text", secret: false },
				}),
			]),
		).toEqual([
			{
				plugin: "builtin:printer",
				name: "PRINTER_ALLOW_PRIVATE",
				kind: "outbound",
				secret: false,
			},
			{ plugin: "myorg:budget", name: "MYORG_BUDGET_TOKEN", kind: "text", secret: true },
			{ plugin: "myorg:budget", name: "MYORG_BUDGET_LABEL", kind: "text", secret: false },
		]);
	});

	it("writes a module of plain data, with no imports", () => {
		const source = pluginEnvSource([
			{ plugin: "builtin:calendar", name: "CALDAV_ALLOW_PRIVATE", kind: "outbound", secret: false },
		]);
		expect(source).not.toContain("import ");
		expect(source).toContain(
			'{ plugin: "builtin:calendar", name: "CALDAV_ALLOW_PRIVATE", kind: "outbound", secret: false },',
		);
		expect(pluginEnvSource([])).toContain("export const pluginEnv = [\n] as const;");
	});

	it("writes the module below the root, in its folder", () => {
		const root = mkdtempSync(join(tmpdir(), "plugin-env-"));
		writePluginEnv(root, [
			loaded("builtin:printer", { PRINTER_ALLOW_PRIVATE: { kind: "outbound" } }),
		]);
		const text = readFileSync(join(root, PLUGIN_ENV_MODULE), "utf8");
		expect(text).toContain("PRINTER_ALLOW_PRIVATE");
	});
});
