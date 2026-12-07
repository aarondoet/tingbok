import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import { msg, setContextProvider } from "../i18n/runtime.ts";
import type { BundledManifest } from "./bundled.ts";
import {
	adminSettingsOf,
	allAdminSettings,
	textsOf,
} from "./admin-settings.ts";
import type { PluginSettings, SettingsSchemaSet } from "./settings.ts";

// The plugin's source is 1; the request is in English and its sources are core only, so the plugin is not
// running: its texts still resolve from its own source.
beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const modules = {
	"fixture:one": {
		prefix: "plugin_fixture_one_",
		messages: {
			host_title: msg("plugin_fixture_one_host_title", [[1, "en", "Host"]]),
			host_help: msg("plugin_fixture_one_host_help", [
				[1, "en", "The mail host."],
			]),
			group_title: msg("plugin_fixture_one_group_title", [[1, "en", "Group"]]),
			rows_title: msg("plugin_fixture_one_rows_title", [[1, "en", "Rows"]]),
		},
	},
};

const schema = v.object({
	host: v.pipe(
		v.string(),
		v.title("plugin_fixture_one_host_title"),
		v.description("plugin_fixture_one_host_help"),
	),
	token: v.pipe(v.string(), v.metadata({ secret: true })),
	group: v.object({
		inner: v.pipe(v.string(), v.title("plugin_fixture_one_group_title")),
		other: v.pipe(v.string(), v.title("nav_home")),
	}),
	rows: v.array(
		v.object({
			label: v.pipe(v.string(), v.title("plugin_fixture_one_rows_title")),
		}),
	),
});

function entry(
	id: string,
	settings?: { global?: v.GenericSchema },
): BundledManifest {
	return {
		id,
		sourceId: 1,
		manifest: {
			id,
			version: "1.0.0",
			...(settings ? { settings } : {}),
		} as unknown as PluginManifest,
	};
}

/** A settings binder that answers with fixed stored values; the store itself is not under test here. */
function stored(values: Record<string, unknown>, secrets: string[]) {
	// The binder ignores its arguments: the test fixes what the stored values are.
	return (): PluginSettings =>
		({
			global: {
				get: async () => values,
				view: async () => ({ values, secrets }),
				set: async () => undefined,
			},
		}) as unknown as PluginSettings;
}

describe("textsOf", () => {
	it("resolves the titles and descriptions a plugin owns, nested fields included, and leaves the others out", () => {
		const texts = textsOf(
			"fixture:one" as PluginId,
			1,
			[
				{
					key: "host",
					path: "host",
					optional: false,
					secret: false,
					kind: "text",
					title: "plugin_fixture_one_host_title",
					description: "plugin_fixture_one_host_help",
				} as never,
				{
					key: "group",
					path: "group",
					optional: false,
					secret: false,
					kind: "group",
					fields: [
						{
							key: "inner",
							path: "group.inner",
							optional: false,
							secret: false,
							kind: "text",
							title: "plugin_fixture_one_group_title",
						},
						{
							key: "other",
							path: "group.other",
							optional: false,
							secret: false,
							kind: "text",
							title: "nav_home",
						},
					],
				} as never,
			],
			modules,
		);
		expect(texts).toEqual({
			plugin_fixture_one_host_title: "Host",
			plugin_fixture_one_host_help: "The mail host.",
			plugin_fixture_one_group_title: "Group",
			nav_home: "nav_home",
		});
	});
});

describe("adminSettingsOf", () => {
	it("answers undefined for a plugin without global settings", async () => {
		await expect(
			adminSettingsOf(entry("fixture:one"), stored({}, []), modules),
		).resolves.toBeUndefined();
	});

	it("gives the fields, the values a browser may see, the secrets that hold a value and the texts", async () => {
		const found = await adminSettingsOf(
			entry("fixture:one", { global: schema }),
			stored({ host: "mail.example" }, ["token"]),
			modules,
		);
		expect(found).toBeDefined();
		expect(found!.values).toEqual({ host: "mail.example" });
		expect(found!.secrets).toEqual(["token"]);
		expect(found!.fields.map((field) => field.key)).toEqual([
			"host",
			"token",
			"group",
			"rows",
		]);
		expect(found!.texts).toMatchObject({
			plugin_fixture_one_host_title: "Host",
			plugin_fixture_one_rows_title: "Rows",
		});
	});

	it("reads the view through the binder of the plugin's own schemas", async () => {
		const seen: unknown[] = [];
		const binder = (id: PluginId, schemas: SettingsSchemaSet) => {
			seen.push([id, Object.keys(schemas)]);
			return stored({}, [])();
		};
		await adminSettingsOf(
			entry("fixture:one", { global: schema }),
			binder,
			modules,
		);
		expect(seen).toEqual([["fixture:one", ["global"]]]);
	});
});

describe("allAdminSettings", () => {
	it("keys the settings of every plugin that declares global settings by its id", async () => {
		const result = await allAdminSettings(
			[entry("fixture:one", { global: schema }), entry("fixture:two")],
			stored({}, []),
			modules,
		);
		expect(Object.keys(result)).toEqual(["fixture:one"]);
	});
});
