/*
 * The editor extensions of plugins (`ctx.ui.editor.extension`). They are loaded after the editor opened, each on
 * its own: one that cannot be loaded, or that breaks the editor's rules, is left out and reported, and the
 * editor works without it.
 */
import type {
	EditorExtension,
	EditorExtensionContext,
	PluginId,
	VisualEditorContext,
	VisualEditorExtension,
} from "@tingbok/plugin-sdk";
import type { Extension } from "@codemirror/state";
import { Plugin } from "@tiptap/pm/state";

/** An extension with the plugin it comes from (`ClientRuntime.editorExtensions`). */
export type EditorExtensionEntry = {
	readonly plugin: PluginId;
	readonly extension: EditorExtension;
};

/** An extension that was loaded. */
export type Loaded<Value> = {
	readonly plugin: PluginId;
	readonly value: Value;
};

/** Says that a plugin's part of an editor does not work, and why. */
export type ReportFailure = (plugin: PluginId, error: unknown) => void;

/** Loads one part of every extension, in the order of the plugins; the failed ones are reported and left out. */
async function loadAll<Value>(
	entries: readonly EditorExtensionEntry[],
	load: (extension: EditorExtension) => Promise<Value> | undefined,
	report: ReportFailure,
): Promise<Loaded<Value>[]> {
	const loaded = await Promise.all(
		entries.map(async ({ plugin, extension }) => {
			try {
				const value = await load(extension);
				return value === undefined ? [] : [{ plugin, value }];
			} catch (error) {
				report(plugin, error);
				return [];
			}
		}),
	);
	return loaded.flat();
}

/** Refuses what would let the visual document differ from the text (ADR 0080). */
function checked(extension: VisualEditorExtension): VisualEditorExtension {
	for (const plugin of extension.plugins ?? []) {
		if (!(plugin instanceof Plugin)) {
			throw new TypeError(
				"plugins must be ProseMirror plugins, made with pmState of @tingbok/plugin-sdk/editor",
			);
		}
		if (plugin.spec.appendTransaction || plugin.spec.filterTransaction) {
			throw new TypeError(
				"a plugin must not use appendTransaction or filterTransaction: dispatch a transaction on the view",
			);
		}
	}
	return extension;
}

/** The plugins' parts of the visual editor. */
export const loadVisualExtensions = (
	entries: readonly EditorExtensionEntry[],
	context: VisualEditorContext,
	report: ReportFailure,
): Promise<Loaded<VisualEditorExtension>[]> =>
	loadAll(
		entries,
		(extension) =>
			extension
				.visual?.()
				.then(({ default: setup }) => checked(setup(context))),
		report,
	);

/** The plugins' parts of the source editor. */
export const loadSourceExtensions = (
	entries: readonly EditorExtensionEntry[],
	context: EditorExtensionContext,
	report: ReportFailure,
): Promise<Loaded<Extension>[]> =>
	loadAll(
		entries,
		(extension) =>
			extension.source?.().then(({ default: setup }) => setup(context)),
		report,
	);

/**
 * Adds the extensions one after the other with `apply`, which gets all that are in use so far and throws when the
 * last one does not work. That one is reported, and the editor goes back to the others.
 */
export function addEach<Value>(
	loaded: readonly Loaded<Value>[],
	apply: (used: readonly Loaded<Value>[]) => void,
	report: ReportFailure,
): void {
	let used: readonly Loaded<Value>[] = [];
	for (const entry of loaded) {
		try {
			apply([...used, entry]);
			used = [...used, entry];
		} catch (error) {
			report(entry.plugin, error);
			apply(used);
		}
	}
}

/** Reports a failed extension where a developer looks for it; the user's editor works without it. */
export const logFailure: ReportFailure = (plugin, error) => {
	console.error(`The editor extension of ${plugin} is left out:`, error);
};
