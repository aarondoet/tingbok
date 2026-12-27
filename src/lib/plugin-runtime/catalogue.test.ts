import { describe, expect, it } from "vitest";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import type { PluginRow } from "@tingbok/plugin-sdk/runtime";
import { catalogue } from "./catalogue.ts";
import type {
	InstalledPlugin,
	PluginState,
	Resolution,
} from "@tingbok/plugin-sdk/runtime";

function plugin(
	id: string,
	version: string,
	dependencies?: PluginManifest["dependencies"],
): InstalledPlugin & {
	title: string;
	description: string;
	hasMigrations: boolean;
	hasData: boolean;
} {
	return {
		manifest: {
			id: id as PluginId,
			version,
			apiVersion: "^1.0.0",
			dependencies,
		} as PluginManifest,
		title: `${id} title`,
		description: `${id} description`,
		hasMigrations: false,
		hasData: false,
	};
}

const alpha = plugin("fixture:alpha", "1.2.0");
const beta = plugin("fixture:beta", "1.0.0", {
	required: { "fixture:alpha": "^1.0.0" },
	recommended: { "fixture:gamma": "^2.0.0" },
	optional: { "fixture:delta": "^1.0.0" },
});
const gamma = plugin("fixture:gamma", "1.0.0");
const row = (pluginId: string, enabled: boolean): PluginRow => ({
	pluginId: pluginId as PluginId,
	enabled,
	installedVersion: "1.0.0",
	enableSeq: 1,
});

describe("catalogue", () => {
	it("reports a running plugin with its warnings and suggestions, and its dependants", () => {
		const resolution: Resolution = {
			order: ["fixture:alpha", "fixture:beta"] as PluginId[],
			states: new Map<PluginId, PluginState>([
				[
					"fixture:alpha" as PluginId,
					{ status: "enabled", warnings: [], hints: [] },
				],
				[
					"fixture:beta" as PluginId,
					{
						status: "enabled",
						warnings: [
							{
								code: "optional-version-mismatch",
								dependency: "fixture:delta" as PluginId,
								range: "^1.0.0",
								found: "2.0.0",
							},
						],
						hints: [
							{
								code: "recommended-not-installed",
								dependency: "fixture:gamma" as PluginId,
								range: "^2.0.0",
							},
						],
					},
				],
				["fixture:gamma" as PluginId, { status: "disabled" }],
			]),
			permissions: {} as Resolution["permissions"],
		};
		const views = catalogue({
			plugins: [alpha, beta, gamma],
			rows: [row("fixture:alpha", true), row("fixture:beta", true)],
			resolution,
		});
		const [a, b, g] = views;
		expect(a).toMatchObject({
			id: "fixture:alpha",
			title: "fixture:alpha title",
			version: "1.2.0",
			installedVersion: "1.0.0",
			enabled: true,
			running: true,
			status: "running",
			reasons: [],
			dependents: ["fixture:beta"],
		});
		expect(b).toMatchObject({
			status: "running",
			enabled: true,
			running: true,
			warnings: [
				{ code: "optional-version-mismatch", dependency: "fixture:delta" },
			],
			hints: [
				{ code: "recommended-not-installed", dependency: "fixture:gamma" },
			],
		});
		expect(b!.dependencies).toEqual([
			{
				kind: "required",
				dependency: "fixture:alpha",
				range: "^1.0.0",
				found: "1.2.0",
				satisfied: true,
				running: true,
			},
			{
				kind: "optional",
				dependency: "fixture:delta",
				range: "^1.0.0",
				found: undefined,
				satisfied: false,
				running: false,
			},
			{
				kind: "recommended",
				dependency: "fixture:gamma",
				range: "^2.0.0",
				found: "1.0.0",
				satisfied: false,
				running: false,
			},
		]);
		expect(g).toMatchObject({
			status: "disabled",
			enabled: false,
			installedVersion: undefined,
		});
	});

	it("reports a blocked plugin with its reasons and no warnings", () => {
		const resolution: Resolution = {
			order: [],
			states: new Map([
				[
					"fixture:beta" as PluginId,
					{
						status: "blocked",
						reasons: [
							{
								code: "missing-dependency",
								dependency: "fixture:alpha" as PluginId,
								range: "^1.0.0",
							},
						],
					},
				],
			]),
			permissions: {} as Resolution["permissions"],
		};
		const [view] = catalogue({
			plugins: [beta],
			rows: [row("fixture:beta", true)],
			resolution,
		});
		expect(view).toMatchObject({
			status: "blocked",
			enabled: true,
			running: false,
			reasons: [{ code: "missing-dependency", dependency: "fixture:alpha" }],
			warnings: [],
			hints: [],
		});
		expect(view!.dependencies[0]).toMatchObject({
			satisfied: false,
			found: undefined,
		});
	});

	it("treats a plugin without a resolved state as disabled", () => {
		const [view] = catalogue({
			plugins: [
				{
					...alpha,
					manifest: {
						...alpha.manifest,
						datasetAccess: "purge",
						protocolAccess: ["edit"],
					},
					hasMigrations: true,
					hasData: true,
				},
			],
			rows: [],
			resolution: {
				order: [],
				states: new Map(),
				permissions: {} as Resolution["permissions"],
			},
		});
		expect(view).toMatchObject({
			status: "disabled",
			enabled: false,
			datasetAccess: "purge",
			protocolAccess: ["edit"],
			hasMigrations: true,
			hasData: true,
			dependents: [],
		});
	});

	it("lists the running plugins that use one as optional, as degraded when it is disabled", () => {
		const alpha = plugin("fixture:alpha", "1.0.0");
		const beta = plugin("fixture:beta", "1.0.0", {
			optional: { "fixture:alpha": "*" },
		} as PluginManifest["dependencies"]);
		const gamma = plugin("fixture:gamma", "1.0.0", {
			optional: { "fixture:alpha": "*" },
		} as PluginManifest["dependencies"]);
		const resolution: Resolution = {
			order: ["fixture:alpha" as PluginId, "fixture:beta" as PluginId],
			states: new Map<PluginId, PluginState>(),
			permissions: {} as Resolution["permissions"],
		};
		const [a] = catalogue({
			plugins: [alpha, beta, gamma],
			rows: [row("fixture:alpha", true), row("fixture:beta", true)],
			resolution,
		});
		expect(a?.degradedDependents).toEqual(["fixture:beta"]);
	});
});
