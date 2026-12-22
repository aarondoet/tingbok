import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { outboundAllowList } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import type { LoadedPlugin } from "./validate.ts";
import {
	PLUGIN_ENV_MODULE,
	pluginEnvDeclarations,
	pluginEnvSource,
	writePluginEnv,
} from "./env.ts";

/** A loaded plugin with only what the environment declarations read. */
const loaded = (
	id: string,
	env?: Record<string, v.GenericSchema>,
	secrets?: Record<string, v.GenericSchema>,
) => ({ id, definition: { id, env, secrets } }) as unknown as LoadedPlugin;

describe("plugin environment declarations", () => {
	it("lists every declared variable and secret with its plugin, in plugin order", () => {
		expect(
			pluginEnvDeclarations([
				loaded("builtin:printer", { PRINTER_ALLOW_PRIVATE: outboundAllowList }),
				loaded("builtin:mail"),
				loaded(
					"myorg:budget",
					{ MYORG_BUDGET_LABEL: v.optional(v.string()) },
					{ MYORG_BUDGET_TOKEN: v.string() },
				),
			]),
		).toEqual([
			{ plugin: "builtin:printer", name: "PRINTER_ALLOW_PRIVATE", secret: false },
			{ plugin: "myorg:budget", name: "MYORG_BUDGET_LABEL", secret: false },
			{ plugin: "myorg:budget", name: "MYORG_BUDGET_TOKEN", secret: true },
		]);
	});

	it("writes a module of plain data, with no imports", () => {
		const source = pluginEnvSource([
			{ plugin: "builtin:calendar", name: "CALDAV_ALLOW_PRIVATE", secret: false },
		]);
		expect(source).not.toContain("import ");
		expect(source).toContain(
			'{ plugin: "builtin:calendar", name: "CALDAV_ALLOW_PRIVATE", secret: false },',
		);
		expect(pluginEnvSource([])).toContain("export const pluginEnv = [\n] as const;");
	});

	it("writes the module below the root, in its folder", () => {
		const root = mkdtempSync(join(tmpdir(), "plugin-env-"));
		writePluginEnv(root, [
			loaded("builtin:printer", { PRINTER_ALLOW_PRIVATE: outboundAllowList }),
		]);
		const text = readFileSync(join(root, PLUGIN_ENV_MODULE), "utf8");
		expect(text).toContain("PRINTER_ALLOW_PRIVATE");
	});
});
