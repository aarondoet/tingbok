import type { PluginId } from "@tingbok/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BundledManifest, bundled } from "./bundled.ts";
import { setActivePlugins } from "./instance.ts";
import { lintSettingsOf, type SettingsFor } from "./lint-settings.ts";
import type { PluginSettings } from "./settings.ts";

const { forPlugin } = vi.hoisted(() => ({ forPlugin: vi.fn() }));

// The default store is the instance's; the tests reach it through its `forPlugin` only.
vi.mock("./settings-instance.ts", () => ({
	settingsStore: () => ({ forPlugin }),
}));

/** A settings handle whose views answer the scope and the meeting type they were asked for. */
function fakeSettings(id: string): PluginSettings {
	return {
		global: {
			view: async () => ({ values: { id, scope: "global" }, secrets: [] }),
		},
		user: () => ({ view: async () => ({ values: {}, secrets: [] }) }),
		type: (typeId: string) => ({
			view: async () => ({ values: { id, typeId }, secrets: [] }),
		}),
	} as unknown as PluginSettings;
}

/** A bundled entry with the given settings scopes; the rest of the manifest is not read. */
function entryOf(
	id: string,
	settings?: Record<string, unknown>,
): BundledManifest {
	return {
		id,
		sourceId: 1,
		manifest: { id, settings } as unknown as BundledManifest["manifest"],
	};
}

const ids = (...names: string[]) => names as PluginId[];

afterEach(() => {
	setActivePlugins([]);
	forPlugin.mockReset();
});

describe("lintSettingsOf", () => {
	it("holds the global and meeting-type values of each running plugin that declares them", async () => {
		const settings: SettingsFor = (id) => fakeSettings(id);
		const found = await lintSettingsOf(
			"sitzung",
			ids("builtin:both", "builtin:global", "builtin:type"),
			[
				entryOf("builtin:both", { global: {}, meetingType: {} }),
				entryOf("builtin:global", { global: {} }),
				entryOf("builtin:type", { meetingType: {} }),
			],
			settings,
		);
		expect(found).toEqual({
			"builtin:both": {
				global: { id: "builtin:both", scope: "global" },
				meetingType: { id: "builtin:both", typeId: "sitzung" },
			},
			"builtin:global": { global: { id: "builtin:global", scope: "global" } },
			"builtin:type": {
				meetingType: { id: "builtin:type", typeId: "sitzung" },
			},
		});
	});

	it("leaves out a plugin that is not running, has no settings, or declares only a user scope", async () => {
		const found = await lintSettingsOf(
			"sitzung",
			ids("builtin:user", "builtin:plain"),
			[
				entryOf("builtin:user", { user: {} }),
				entryOf("builtin:plain"),
				entryOf("builtin:stopped", { global: {} }),
			],
			(id) => fakeSettings(id),
		);
		expect(found).toEqual({});
	});

	it("reads the running plugins and their manifests when not told", async () => {
		setActivePlugins(ids("builtin:attendance"));
		forPlugin.mockImplementation((id: string) => fakeSettings(id));
		const found = await lintSettingsOf("sitzung");
		expect(found).toEqual({
			"builtin:attendance": {
				meetingType: { id: "builtin:attendance", typeId: "sitzung" },
			},
		});
		expect(bundled.some((entry) => entry.id === "builtin:attendance")).toBe(
			true,
		);
		expect(forPlugin).toHaveBeenCalledWith(
			"builtin:attendance",
			expect.objectContaining({ meetingType: expect.anything() }),
		);
	});
});
