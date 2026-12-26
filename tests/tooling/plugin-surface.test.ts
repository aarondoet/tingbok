/*
 * The plugin contract against its use. A slot, override, hook step or field that is typed in the SDK and
 * that nothing consumes looks usable to a plugin author and does nothing. Every part of the contract
 * therefore needs a consumer in the host, and every hook point a plugin declares needs code that fires it.
 *
 * `GAPS` lists what has no consumer yet, with the task that adds it. The comparison is exact, so a task
 * that closes a gap also takes it off the list, and the list ends empty.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import type { EditorExtension } from "@tingbok/plugin-sdk";
import { plugins as builtins } from "../../plugins.config.ts";
import { CORE_MODES } from "../../packages/plugin-sdk/src/runtime/hooks.ts";
import { SNAPSHOT_COMPILER_OPTIONS } from "../../packages/plugin-sdk/src/tooling/api-generate.ts";
import { unfiredHookPoints } from "../../packages/plugin-sdk/src/tooling/hook-points.ts";
import { testedPlugins } from "../../scripts/official/folders.ts";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import {
	firedPoints,
	membersOf,
	readMembers,
	renderedSlots,
	replaceableComponents,
	unionMembers,
	usesNavigation,
	usesRuntime,
} from "../helpers/plugin-surface.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const FIXTURE = "tests/fixtures/plugins/example-surface";

const GAPS = {
	/** `SlotName`s that no page renders. */
	slots: ["pdf.section"], // B13: becomes a server hook
	/** `ReplaceableComponent`s that no page offers for replacement. */
	overrides: [] as string[],
	/** `UiExtensions` methods whose registrations nothing reads. */
	ui: [] as string[],
	/** Fields of a navigation entry that the navigation does not show. */
	navigation: [] as string[],
	/** Fields of a syntax contribution that nothing reads. */
	syntax: [
		"SyntaxContribution.transforms", // B13
		"Identity.resolve", // B13
		"CheckboxState.label", // B13
		"CheckboxState.icon", // B13
	],
	/** Steps of core hook points that never run. */
	points: [
		"auth.login before",
		"plugin.enable before",
		"plugin.disable before",
	], // B13
	/** Hook points a plugin declares and never fires. */
	pluginPoints: ["builtin:people/person.resolve-extra"], // B13
};

/** What reads the registrations of each `UiExtensions` method. */
const UI_CONSUMERS: Record<string, () => boolean> = {
	slot: () => usesRuntime("slots"),
	override: () => usesRuntime("overrides"),
	route: () => usesRuntime("match"),
	navItem: () => usesRuntime("navigation"),
	settingsPanel: () =>
		renderedSlots().has("settings.admin") &&
		renderedSlots().has("settings.user"),
	dashboardWidget: () => renderedSlots().has("dashboard.widget"),
	settingWidget: () => usesRuntime("settingWidgets"),
	editor: () => usesRuntime("editorExtensions") && usesRuntime("fieldWidget"),
	render: () => usesRuntime("renderer"),
};

describe("the parts of the contract a host page consumes", () => {
	it("renders every slot", () => {
		const rendered = renderedSlots();
		const names = unionMembers("plugin/context.ts", "SlotName");
		expect(names.filter((name) => !rendered.has(name))).toEqual(GAPS.slots);
		// A rendered name outside the type is one no plugin can register for.
		expect([...rendered].filter((name) => !names.includes(name))).toEqual([]);
	});

	it("offers every replaceable component for replacement", () => {
		const offered = replaceableComponents();
		const names = unionMembers("plugin/context.ts", "ReplaceableComponent");
		expect(names.filter((name) => !offered.has(name))).toEqual(GAPS.overrides);
	});

	it("reads what every method of ctx.ui registers", () => {
		const methods = membersOf("plugin/context.ts", "UiExtensions");
		// A new method needs its consumer named here.
		expect(Object.keys(UI_CONSUMERS)).toEqual(methods);
		expect(methods.filter((name) => !UI_CONSUMERS[name]!())).toEqual(GAPS.ui);
	});

	it("shows every field of a navigation entry", () => {
		const fields = ["label", "href", "icon", "when"];
		expect(fields.filter((name) => !usesNavigation(name))).toEqual(
			GAPS.navigation,
		);
	});
});

describe("the parts of the contract the document engine consumes", () => {
	it("reads every field of a syntax contribution", () => {
		// `InlineTrigger` is missing here: the parser reads its fields through its own type, `InlineRule`.
		const unread = [
			"SyntaxContribution",
			"Identity",
			"NestingRules",
			"LintRuleDef",
			"Abbreviation",
			"CheckboxState",
			"BlockDocs",
		].flatMap((name) => {
			const read = readMembers("syntax/types.ts", name);
			return membersOf("syntax/types.ts", name)
				.filter((member) => !read.has(member))
				.map((member) => `${name}.${member}`);
		});
		expect(unread).toEqual(GAPS.syntax);
	});
});

describe("hook points", () => {
	it("runs every step the core points allow", () => {
		const fired = firedPoints();
		const steps = Object.entries(CORE_MODES).flatMap(([point, modes]) =>
			modes.map((mode) => ({ point, mode })),
		);
		const idle = steps.filter(({ point, mode }) => {
			const step = mode === "after" || mode === "wrap" ? mode : "own";
			return !fired.has(`${point} ${step}`);
		});
		expect(idle.map(({ point, mode }) => `${point} ${mode}`)).toEqual(
			GAPS.points,
		);
	});

	it("fires every point a plugin of this repository declares", () => {
		// The committed snapshots list the declared points; the check `plugin-versions` keeps them current.
		const declared = [...builtins, ...testedPlugins(ROOT)]
			.map((folder) => join(ROOT, folder))
			.filter((folder) => existsSync(join(folder, "api.snapshot.json")))
			.map((folder) => {
				const { id, api } = JSON.parse(
					readFileSync(join(folder, "api.snapshot.json"), "utf8"),
				) as { id: string; api: { hookPoints?: Record<string, unknown> } };
				return { id, folder, points: Object.keys(api.hookPoints ?? {}) };
			})
			.filter(({ points }) => points.length > 0);
		const program = ts.createProgram(
			declared.map(({ folder }) => join(folder, "server.ts")),
			SNAPSHOT_COMPILER_OPTIONS,
		);
		expect(declared.map(({ id }) => id)).toContain("builtin:people");
		expect(
			declared.flatMap(({ id, folder, points }) =>
				unfiredHookPoints(program, folder, points).map(
					(name) => `${id}/${name}`,
				),
			),
		).toEqual(GAPS.pluginPoints);
	}, 120_000);
});

describe("the fixture plugin", () => {
	it("adds something to every slot the host renders and replaces every replaceable component", async () => {
		const texts = JSON.parse(
			readFileSync(join(ROOT, FIXTURE, "messages/en.json"), "utf8"),
		) as Record<string, string>;
		vi.doMock("../fixtures/plugins/example-surface/i18n.gen.js", () =>
			sampleMessages("plugin_example_surface_", Object.keys(texts)),
		);
		const component = () => ({ default: {} });
		vi.doMock("../fixtures/plugins/example-surface/DueField.svelte", component);
		vi.doMock("../fixtures/plugins/example-surface/Header.svelte", component);
		vi.doMock("../fixtures/plugins/example-surface/Row.svelte", component);
		vi.doMock("../fixtures/plugins/example-surface/Marker.svelte", component);
		vi.doMock("../fixtures/plugins/example-surface/Tool.svelte", component);
		vi.doMock(
			"../fixtures/plugins/example-surface/UserEntry.svelte",
			component,
		);
		vi.doMock("../fixtures/plugins/example-surface/Widget.svelte", component);
		const entry = (
			await import("../fixtures/plugins/example-surface/client.ts")
		).default;
		const used = new Set<string>();
		const replaced = new Set<string>();
		const extensions: EditorExtension[] = [];
		const fields: string[] = [];
		const slot = (name: string) => used.add(name.replace(/:.*/, ":*"));
		await entry.setup({
			ui: {
				slot,
				override: (key: string) => replaced.add(key),
				settingsPanel: (scope: string) => slot(`settings.${scope}`),
				dashboardWidget: () => slot("dashboard.widget"),
				settingWidget: (name: string) => slot(`settings.widget:${name}`),
				navItem: () => {},
				editor: {
					extension: (extension: EditorExtension) => extensions.push(extension),
					fieldWidget: (lang: string, field: string) =>
						fields.push(`${lang}.${field}`),
				},
				render: () => {},
			},
		} as never);
		expect([...used].sort()).toEqual([...renderedSlots()].sort());
		expect([...replaced].sort()).toEqual([...replaceableComponents()].sort());
		expect(extensions.map((extension) => Object.keys(extension))).toEqual([
			["visual", "source"],
		]);
		expect(fields).toEqual(["todo.due"]);
	});
});
