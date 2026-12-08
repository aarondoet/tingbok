import { describe, expect, it } from "vitest";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import {
	type BundledManifest,
	bundledIds,
	bundledInfo,
	bundledVersion,
	builtInIds,
	declaredRangeOf,
	installedOf,
	ownedSourceIds,
	pluginMessageOf,
	serverEntries,
	sourceOf,
} from "./bundled.ts";
import { msg, textInSources } from "../i18n/runtime.ts";

const entries: BundledManifest[] = [
	{
		id: "fixture:one",
		sourceId: 1,
		manifest: {
			id: "fixture:one",
			version: "1.0.0",
		} as unknown as PluginManifest,
	},
	{
		id: "fixture:two",
		sourceId: 2,
		manifest: {
			id: "fixture:two",
			version: "2.1.0",
		} as unknown as PluginManifest,
	},
];

describe("bundled plugins", () => {
	it("counts only the builtin namespace as built-in, in build order", () => {
		const builtIn = (name: string): BundledManifest => ({
			id: `builtin:${name}`,
			sourceId: 3,
			manifest: {} as PluginManifest,
		});
		expect(
			builtInIds([builtIn("todos"), ...entries, builtIn("people")]),
		).toEqual(["builtin:todos", "builtin:people"]);
		expect(builtInIds(entries)).toEqual([]);
	});

	it("lists the bundled manifests for the registry", () => {
		expect(installedOf(entries).map((p) => p.manifest.id)).toEqual([
			"fixture:one",
			"fixture:two",
		]);
	});

	it("gives each plugin its message source, and none for a plugin that is not bundled", () => {
		expect(sourceOf("fixture:two" as PluginId, entries)).toBe(2);
		expect(sourceOf("fixture:none" as PluginId, entries)).toBeUndefined();
	});

	it("gives the version and the migrations folder, when there is one", () => {
		const folders = [{ id: "fixture:one", folder: "/migrations/one" }];
		expect(bundledInfo("fixture:one" as PluginId, entries, folders)).toEqual({
			version: "1.0.0",
			folder: "/migrations/one",
		});
		expect(bundledInfo("fixture:two" as PluginId, entries, folders)).toEqual({
			version: "2.1.0",
			folder: undefined,
		});
		expect(
			bundledInfo("fixture:none" as PluginId, entries, folders),
		).toBeUndefined();
	});
});

describe("the bundled version", () => {
	it("gives the version of a bundled plugin, and none for one the build does not include", () => {
		expect(bundledVersion("fixture:two" as PluginId, entries)).toBe("2.1.0");
		expect(bundledVersion("fixture:none" as PluginId, entries)).toBeUndefined();
	});
});

describe("the owned message sources", () => {
	it("lists the source of every bundled plugin", () => {
		expect(ownedSourceIds(entries)).toEqual([1, 2]);
	});
});

describe("the server entries of the bundled plugins", () => {
	it("gives the entries of the plugins that have one, with their manifest and version", () => {
		const entry = { actions: {}, setup: () => undefined };
		const modules = { "fixture:two": entry };
		const [found] = serverEntries(entries, modules);
		expect(serverEntries(entries, modules)).toHaveLength(1);
		expect(found?.id).toBe("fixture:two");
		expect(found?.version).toBe("2.1.0");
		expect(found?.manifest).toBe(entries[1]?.manifest);
		expect(found?.entry).toBe(entry);
	});

	it("gives nothing when no plugin has a server entry", () => {
		expect(serverEntries(entries, {})).toEqual([]);
	});
});

describe("the ranges a plugin declares", () => {
	const consumer: BundledManifest = {
		id: "fixture:consumer",
		sourceId: 3,
		manifest: {
			id: "fixture:consumer",
			version: "1.0.0",
			dependencies: {
				required: { "fixture:one": "^1.0.0" },
				optional: { "fixture:two": "~2.1.0" },
				recommended: { "fixture:three": ">=1.0.0" },
			},
		} as unknown as PluginManifest,
	};
	const all = [...entries, consumer];

	it("gives the range of a required, optional or recommended dependency", () => {
		expect(
			declaredRangeOf(
				"fixture:consumer" as PluginId,
				"fixture:one" as PluginId,
				all,
			),
		).toBe("^1.0.0");
		expect(
			declaredRangeOf(
				"fixture:consumer" as PluginId,
				"fixture:two" as PluginId,
				all,
			),
		).toBe("~2.1.0");
		expect(
			declaredRangeOf(
				"fixture:consumer" as PluginId,
				"fixture:three" as PluginId,
				all,
			),
		).toBe(">=1.0.0");
	});

	it("gives nothing for a plugin that declares no such dependency, or is not bundled", () => {
		expect(
			declaredRangeOf(
				"fixture:one" as PluginId,
				"fixture:two" as PluginId,
				all,
			),
		).toBeUndefined();
		expect(
			declaredRangeOf(
				"fixture:none" as PluginId,
				"fixture:two" as PluginId,
				all,
			),
		).toBeUndefined();
	});

	it("gives nothing for a plugin without any dependencies", () => {
		expect(
			declaredRangeOf(
				"fixture:one" as PluginId,
				"fixture:one" as PluginId,
				entries,
			),
		).toBeUndefined();
	});
});

describe("bundledIds", () => {
	it("lists the ids in build order", () => {
		expect(bundledIds(entries)).toEqual(["fixture:one", "fixture:two"]);
	});
});

describe("pluginMessageOf", () => {
	const modules = {
		"fixture:one": {
			prefix: "plugin_fixture_one_",
			messages: { title: msg("plugin_fixture_one_title", [[1, "en", "One"]]) },
		},
	};

	it("finds a plugin's own key by its prefix and short name", () => {
		const message = pluginMessageOf(
			"fixture:one" as PluginId,
			"plugin_fixture_one_title",
			modules,
		);
		expect(textInSources(message!, [1, 0], { locale: "en" })).toBe("One");
	});

	it("answers undefined for a key outside the plugin's prefix, an unknown short name, or an unknown plugin", () => {
		expect(
			pluginMessageOf("fixture:one" as PluginId, "nav_home", modules),
		).toBeUndefined();
		expect(
			pluginMessageOf(
				"fixture:one" as PluginId,
				"plugin_fixture_one_missing",
				modules,
			),
		).toBeUndefined();
		expect(
			pluginMessageOf(
				"fixture:two" as PluginId,
				"plugin_fixture_two_title",
				modules,
			),
		).toBeUndefined();
	});
});
