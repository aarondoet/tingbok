import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { PluginManifest } from "@tingbok/plugin-sdk";
import type { PluginFolder } from "./sources.ts";
import { type LoadedPlugin, validatePlugins } from "./validate.ts";

/** A message reference, as `m.<key>` is at runtime. */
const message = (key: string) => Object.assign(() => key, { key });

function plugin(
	id: string,
	manifest: Partial<PluginManifest> = {},
	files: Partial<PluginFolder> = {},
): LoadedPlugin {
	const [namespace, name] = id.split(":") as [string, string];
	return {
		id: id as `${string}:${string}`,
		dir: `/repo/${namespace}/${name}`,
		manifest: `/repo/${namespace}/${name}/manifest.ts`,
		messagesDir: "",
		translationsDir: "",
		migrationsDir: undefined,
		...files,
		definition: {
			id: id as `${string}:${string}`,
			version: "1.0.0",
			apiVersion: "^1.0.0",
			title: message("title"),
			description: message("description"),
			...manifest,
		},
	} as LoadedPlugin;
}

describe("validatePlugins", () => {
	it("accepts valid plugins", () => {
		expect(validatePlugins([plugin("builtin:a"), plugin("builtin:b")])).toEqual([]);
	});

	it("reports a manifest whose id differs from the package's", () => {
		const issues = validatePlugins([plugin("builtin:a", { id: "builtin:z" as never })]);
		expect(issues).toEqual([
			{
				plugin: "builtin:a",
				message: `the manifest's id "builtin:z" does not match tingbokPlugin.id "builtin:a"`,
			},
		]);
	});

	it("reports the problems of the manifest itself", () => {
		const issues = validatePlugins([plugin("builtin:a", { version: "nope" })]);
		expect(issues).toEqual([
			expect.objectContaining({ plugin: "builtin:a", message: expect.stringMatching(/^version: /) }),
		]);
	});

	it("reports two plugins whose message prefixes collide", () => {
		const issues = validatePlugins([plugin("a-b:c"), plugin("a:b-c")]);
		expect(issues).toEqual([
			{
				plugin: "a:b-c",
				message: "its message prefix plugin_a_b_c_ is the same as that of a-b:c",
			},
		]);
	});

	it("reports the same id declared by two folders", () => {
		const issues = validatePlugins([plugin("builtin:a"), plugin("builtin:a")]);
		expect(issues).toContainEqual({
			plugin: "builtin:a",
			message: "2 plugin folders declare this id",
		});
	});

	it("fails a built-in dependency whose range the bundled version does not satisfy", () => {
		const required = plugin("builtin:a", { dependencies: { required: { "builtin:b": "^2.0.0" } } });
		const optional = plugin("builtin:c", { dependencies: { optional: { "builtin:b": "^2.0.0" } } });
		const b = plugin("builtin:b", { version: "1.2.0" });
		expect(validatePlugins([required, optional, b])).toEqual([
			{ plugin: "builtin:a", message: "requires builtin:b ^2.0.0, but the bundled version is 1.2.0" },
			{ plugin: "builtin:c", message: "requires builtin:b ^2.0.0, but the bundled version is 1.2.0" },
		]);
	});

	it("accepts a satisfied built-in dependency", () => {
		const a = plugin("builtin:a", { dependencies: { required: { "builtin:b": "^1.0.0" } } });
		expect(validatePlugins([a, plugin("builtin:b", { version: "1.2.0" })])).toEqual([]);
	});

	it("ignores recommended dependencies, absent built-ins and third-party targets", () => {
		const a = plugin("builtin:a", {
			dependencies: {
				recommended: { "builtin:b": "^9.0.0" },
				required: { "builtin:missing": "^1.0.0", "acme:x": "^9.0.0" },
			},
		});
		const x = plugin("acme:x", { version: "1.0.0" });
		expect(validatePlugins([a, plugin("builtin:b", { version: "1.0.0" }), x])).toEqual([]);
	});
});

describe("environment variables", () => {
	it("refuses a variable that two plugins declare, as a variable or as a secret", () => {
		const issues = validatePlugins([
			plugin("builtin:printer", { env: { SHARED_ALLOW_PRIVATE: v.string() } }),
			plugin("builtin:calendar", { secrets: { SHARED_ALLOW_PRIVATE: v.string() } }),
		]);
		expect(issues).toEqual([
			{
				plugin: "builtin:calendar",
				message:
					"env.SHARED_ALLOW_PRIVATE is also declared by builtin:printer; each variable has one owner",
			},
		]);
	});

	it("accepts variables that different plugins name differently", () => {
		expect(
			validatePlugins([
				plugin("builtin:printer", { env: { PRINTER_ALLOW_PRIVATE: v.string() } }),
				plugin("builtin:calendar", { env: { CALDAV_ALLOW_PRIVATE: v.string() } }),
			]),
		).toEqual([]);
	});
});
