import { describe, expect, it } from "vitest";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import {
	type BundledManifest,
	bundledInfo,
	installedOf,
	ownedSourceIds,
	sourceOf,
} from "./bundled.ts";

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

describe("the owned message sources", () => {
	it("lists the source of every bundled plugin", () => {
		expect(ownedSourceIds(entries)).toEqual([1, 2]);
	});
});
