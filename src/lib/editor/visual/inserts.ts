/*
 * The Insert menu and the slash palette of the visual editor: the block kinds that can be inserted, in
 * their order, grouped by the plugin that owns them. Core's own blocks come first; a block of a
 * plugin is listed when the plugin gives it insert metadata.
 *
 * A block may not be inserted inside an internal part when its kind is not allowed there (the nesting
 * matrix of the registry). The editor then disables the entry and says why.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import {
	CORE_INTERNAL_KIND,
	insertCheck,
	kindOf,
} from "#lib/syntax/nesting.ts";
import type { I18nKey } from "@tingbok/plugin-sdk";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { typeBlockText } from "../bridge/projection.ts";

/** A core insert: a Markdown block that core writes itself. */
export type CorePresetId =
	| "agenda-item"
	| "subheading"
	| "quote"
	| "rule"
	| "bullet-list"
	| "ordered-list"
	| "task-list"
	| "table"
	| "image";

/** One entry of the Insert menu. */
export interface InsertEntry {
	/** A stable identifier of the entry (`core:<preset>`, or `<pluginId>:<lang>`). */
	readonly id: string;
	/** The plugin that owns the entry; `core` for core's own. */
	readonly pluginId: string;
	/** The position of the entry within its group. */
	readonly order: number;
	/** The entry's kind for the nesting rules; core's presets have none. */
	readonly kind: string | undefined;
	/** The Markdown the entry inserts. */
	readonly source: string;
	/** The block type's `lang`, when the entry inserts a registered block type. */
	readonly lang?: string;
	/** The label's message, when the plugin gives one. */
	readonly label?: I18nKey;
	/** The entry's icon name, when the plugin gives one. */
	readonly icon?: string;
}

/** The core presets, in menu order. The agenda item is an H2 and the subheading an H3. */
const CORE_PRESETS: readonly CorePresetId[] = [
	"agenda-item",
	"subheading",
	"bullet-list",
	"ordered-list",
	"task-list",
	"quote",
	"table",
	"image",
	"rule",
];

/** The Insert menu's image entry: the editor opens the attachment picker for it instead of inserting text. */
export const IMAGE_INSERT_ID = "core:image";

/** The Markdown a core preset inserts. */
export function presetSource(preset: CorePresetId): string {
	switch (preset) {
		case "agenda-item":
			return "## ";
		case "subheading":
			return "### ";
		case "bullet-list":
			return "- ";
		case "ordered-list":
			return "1. ";
		case "task-list":
			return "- [ ] ";
		case "quote":
			return "> ";
		case "table":
			return "| Column | Column |\n| --- | --- |\n|  |  |";
		case "rule":
			return "---";
		// The picker inserts the chosen images; the entry itself has no text.
		case "image":
			return "";
	}
}

/** The front matter a plugin's defaults give, in YAML, or null when they give none. */
function frontMatterOf(defaults: unknown): string | null {
	if (
		defaults === undefined ||
		defaults === null ||
		typeof defaults !== "object"
	) {
		return null;
	}
	const entries = Object.entries(defaults as Record<string, unknown>);
	if (entries.length === 0) {
		return null;
	}
	return entries
		.map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
		.join("\n")
		.concat("\n");
}

/** Every entry of the Insert menu, core's presets first, then the plugins' block types. */
export function insertEntries(registry: SyntaxRegistry): InsertEntry[] {
	const presets: InsertEntry[] = CORE_PRESETS.map((preset, order) => ({
		id: `core:${preset}`,
		pluginId: "core",
		order,
		kind: undefined,
		source: presetSource(preset),
	}));
	const blocks: InsertEntry[] = [];
	for (const registration of registry.registrations) {
		const { contribution, pluginId } = registration;
		const insert = contribution.insert;
		const lang = contribution.lang;
		if (insert === undefined || lang === undefined) {
			continue;
		}
		blocks.push({
			id: `${pluginId}:${lang}`,
			pluginId,
			order: insert.order,
			kind: kindOf(registration),
			source: typeBlockText(lang, frontMatterOf(insert.defaultData), ""),
			lang,
			label: insert.label,
			icon: insert.icon,
		});
	}
	blocks.sort(
		(a, b) =>
			a.pluginId.localeCompare(b.pluginId) ||
			a.order - b.order ||
			a.id.localeCompare(b.id),
	);
	return [...presets, ...blocks];
}

/**
 * Whether an entry may be inserted at a point, and the reason when it may not. A point inside an
 * internal part is inside `core/internal`: an entry whose kind the registry does not allow there is
 * refused. An agenda item is never allowed inside an internal part.
 */
export function insertAllowed(
	entry: InsertEntry,
	registry: SyntaxRegistry,
	insideInternal: boolean,
): boolean {
	if (!insideInternal) {
		return true;
	}
	if (entry.id === "core:agenda-item") {
		return false;
	}
	if (entry.kind === undefined) {
		return true;
	}
	return insertCheck(registry.nesting, [CORE_INTERNAL_KIND], entry.kind)
		.allowed;
}

/** The text of an entry's label: the plugin's message, or core's own. */
export function entryLabel(entry: InsertEntry): string {
	if (entry.label !== undefined) {
		return (entry.label as unknown as () => string)();
	}
	switch (entry.id) {
		case "core:agenda-item":
			return m.visual_editor_agenda_item();
		case "core:subheading":
			return m.visual_editor_subheading();
		case "core:bullet-list":
			return m.visual_editor_bullets();
		case "core:ordered-list":
			return m.visual_editor_numbers();
		case "core:image":
			return m.visual_editor_image();
		case "core:task-list":
			return m.visual_editor_tasks();
		case "core:quote":
			return m.visual_editor_quote();
		case "core:table":
			return m.visual_editor_table();
		default:
			return m.visual_editor_rule();
	}
}
