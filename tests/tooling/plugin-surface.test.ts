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
import type {
	EditorExtension,
	PluginId,
	RenderOptions,
} from "@tingbok/plugin-sdk";
import { plugins as builtins } from "../../plugins.config.ts";
import { PROTOCOL_ACCESS_RIGHTS } from "../../packages/plugin-sdk/src/plugin/protocol-writes.ts";
import { CORE_MODES } from "../../packages/plugin-sdk/src/runtime/hooks.ts";
import { SNAPSHOT_COMPILER_OPTIONS } from "../../packages/plugin-sdk/src/tooling/api-generate.ts";
import { unfiredHookPoints } from "../../packages/plugin-sdk/src/tooling/hook-points.ts";
import { unrenderedParts } from "../../packages/plugin-sdk/src/tooling/surface.ts";
import { testedPlugins } from "../../scripts/official/folders.ts";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import {
	contextMembers,
	demandedAccess,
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
	/** Slots of the app that no page renders. */
	slots: [] as string[],
	/** Components of the app that no page offers for replacement. */
	overrides: [] as string[],
	/** `UiExtensions` methods whose registrations nothing reads. */
	ui: [] as string[],
	/** Fields of a navigation entry that the navigation does not show. */
	navigation: [] as string[],
	/** Fields of a syntax contribution that nothing reads. */
	syntax: [] as string[],
	/** Steps of core hook points that never run. */
	points: [] as string[],
	/** Hook points a plugin declares and never fires. */
	pluginPoints: [] as string[],
	/** Slots and components a plugin declares and never renders. */
	pluginParts: [] as string[],
};

/**
 * The committed API snapshots of this repository's plugins, which list what each declares. The check
 * `plugin-versions` keeps them current.
 */
const snapshots = () =>
	[...builtins, ...testedPlugins(ROOT)]
		.map((folder) => join(ROOT, folder))
		.filter((folder) => existsSync(join(folder, "api.snapshot.json")))
		.map((folder) => {
			const { id, api } = JSON.parse(
				readFileSync(join(folder, "api.snapshot.json"), "utf8"),
			) as {
				id: string;
				api: Record<
					"hookPoints" | "slots" | "components",
					Record<string, unknown>
				>;
			};
			return { id, folder, api };
		});

/** What reads the registrations of each `UiExtensions` method. */
const UI_CONSUMERS: Record<string, () => boolean> = {
	slot: () => renderedSlots().size > 0,
	override: () => replaceableComponents().size > 0,
	route: () => usesRuntime("match"),
	navItem: () => usesRuntime("navigation"),
	settingsPanel: () =>
		renderedSlots().has("settings.admin") &&
		renderedSlots().has("settings.user"),
	dashboardWidget: () => renderedSlots().has("dashboard.widget"),
	settingWidget: () => usesRuntime("settingWidgets"),
	editor: () => usesRuntime("editorExtensions") && usesRuntime("fieldWidget"),
	render: () => usesRuntime("renderer") && usesRuntime("view"),
};

describe("the parts of the contract a host page consumes", () => {
	it("renders every slot", () => {
		const rendered = renderedSlots();
		const names = unionMembers("plugin/context.ts", "HostSlotName");
		expect(names.filter((name) => !rendered.has(name))).toEqual(GAPS.slots);
		// A rendered name outside the type is one no plugin can register for.
		expect([...rendered].filter((name) => !names.includes(name))).toEqual([]);
	});

	it("offers every replaceable component for replacement", () => {
		const offered = replaceableComponents();
		const names = unionMembers("plugin/context.ts", "HostComponentName");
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

describe("the plugin guide", () => {
	it.each(["en", "de"])("names every part of the contract (%s)", (locale) => {
		const guide = readFileSync(
			join(ROOT, `docs/${locale}/plugin-development.md`),
			"utf8",
		);
		const parts = [
			...contextMembers("ServerContext"),
			...contextMembers("ClientContext"),
			...unionMembers("plugin/context.ts", "HostSlotName"),
			...unionMembers("plugin/context.ts", "HostComponentName"),
			...Object.keys(CORE_MODES),
		];
		expect(parts).toContain("ctx.protocols.readTree");
		expect(parts).toContain("ctx.ui.editor.fieldWidget");
		// A slot for any block type or setting ends in `*`; the guide writes `<lang>` or `<name>`.
		const missing = parts.filter(
			(part) =>
				!guide.includes(
					part.endsWith("*") ? `\`${part.slice(0, -1)}<` : `\`${part}\``,
				),
		);
		expect(missing).toEqual([]);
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
		const declared = snapshots()
			.map(({ id, folder, api }) => ({
				id,
				folder,
				points: Object.keys(api.hookPoints),
			}))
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

describe("the changes to protocols a plugin declares", () => {
	it("asks for the declaration of every kind", () => {
		expect([...demandedAccess()].sort()).toEqual(
			[...PROTOCOL_ACCESS_RIGHTS].sort(),
		);
	});
});

describe("the slots and components of plugins", () => {
	const named = (names: Record<string, unknown>) =>
		Object.keys(names).map((name) => ({ name }));

	it("renders every one that a plugin of this repository declares", () => {
		expect(
			snapshots().flatMap(({ id, folder, api }) =>
				unrenderedParts(
					{
						id: id as PluginId,
						slots: named(api.slots),
						components: named(api.components),
					},
					folder,
				).map((part) => `${id}: ${part}`),
			),
		).toEqual(GAPS.pluginParts);
	});

	it("renders those of the fixture plugin, which shows how", () => {
		expect(
			unrenderedParts(
				{
					id: "example:surface",
					slots: [{ name: "note.actions" }],
					components: [{ name: "Note" }],
				},
				join(ROOT, FIXTURE),
			),
		).toEqual([]);
	});
});

/** The slots and components that the built-in plugins open to others, as their API snapshots name them. */
function declaredParts(): Set<string> {
	return new Set(
		builtins.flatMap((folder) => {
			const { id, api } = JSON.parse(
				readFileSync(join(ROOT, folder, "api.snapshot.json"), "utf8"),
			) as { id: string; api: Record<string, object> };
			return [api.slots, api.components].flatMap((part) =>
				Object.keys(part!).map((name) => `${id}/${name}`),
			);
		}),
	);
}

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
		vi.doMock(
			"../fixtures/plugins/example-surface/NoteBlock.svelte",
			component,
		);
		vi.doMock("../fixtures/plugins/example-surface/Notes.svelte", component);
		vi.doMock("../fixtures/plugins/example-surface/NoteView.svelte", component);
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
		const blocks: string[] = [];
		/** What belongs to another plugin (`<plugin id>/<name>`), not to the app. */
		const ofPlugins: string[] = [];
		const ofApp = (name: string) => {
			if (name.includes("/")) ofPlugins.push(name);
			return !name.includes("/");
		};
		const slot = (name: string) => {
			if (ofApp(name)) used.add(name.replace(/:.*/, ":*"));
		};
		await entry.setup({
			ui: {
				slot,
				override: (key: string) => {
					if (ofApp(key)) replaced.add(key);
				},
				settingsPanel: (scope: string) => slot(`settings.${scope}`),
				dashboardWidget: () => slot("dashboard.widget"),
				// The slot is the app's, whatever the control is called.
				settingWidget: () => used.add("settings.widget:*"),
				navItem: () => {},
				route: () => {},
				editor: {
					extension: (extension: EditorExtension) => extensions.push(extension),
					fieldWidget: (lang: string, field: string) =>
						fields.push(`${lang}.${field}`),
				},
				render: (lang: string, _component: unknown, options: RenderOptions) =>
					blocks.push(`${lang} ${Object.keys(options).join()}`),
			},
		} as never);
		expect([...used].sort()).toEqual([...renderedSlots()].sort());
		expect([...replaced].sort()).toEqual([...replaceableComponents()].sort());
		// What it adds to other plugins is declared by them.
		expect(ofPlugins).not.toEqual([]);
		expect(ofPlugins.filter((name) => !declaredParts().has(name))).toEqual([]);
		expect(blocks).toEqual(["surface-note view"]);
		expect(extensions.map((extension) => Object.keys(extension))).toEqual([
			["visual", "source"],
		]);
		expect(fields).toEqual(["todo.due"]);
	});
});
