/*
 * What a plugin adds to the editors (`ctx.ui.editor.extension`). The text is the document: both editors show
 * the same Markdown, so an extension changes how the text looks and how it is edited, never what a document
 * may contain.
 */
import type { Extension } from "@codemirror/state";
import type { Plugin } from "@tiptap/pm/state";
import type { NodeViewConstructor } from "@tiptap/pm/view";
import type { ActionsClient, PluginActions } from "../plugin/actions-client.ts";

/** What the host tells an extension about the editor it is loaded into. */
export interface EditorExtensionContext {
	/** The protocol being edited. */
	protocolId: string;
	/** The locale of the page. */
	locale: string;
	/** The time zone of the protocol. */
	timeZone: string;
	/** Whether the text cannot be changed now. Ask each time: it changes while the editor is open. */
	isReadOnly(): boolean;
	/**
	 * The actions of a plugin, yours or one you depend on, as `usePluginActions` gives them to a component. The user's
	 * rights are checked on the server with each call.
	 */
	actions<Id extends keyof PluginActions & string>(
		id: Id,
	): ActionsClient<PluginActions[Id]>;
	/** Says a message, already translated, to users of a screen reader. */
	announce(message: string): void;
}

export interface VisualEditorContext extends EditorExtensionContext {
	/**
	 * Writes one key of the front matter of the block a node view shows (`getPos` is the function the node view
	 * got); `undefined` removes the key.
	 */
	setField(getPos: () => number | undefined, key: string, value: unknown): void;
}

export interface VisualEditorExtension {
	/**
	 * ProseMirror plugins: key bindings, decorations, state of your own. To change the text, dispatch a
	 * transaction on the view. A plugin with `appendTransaction` or `filterTransaction` is refused, because it
	 * would change or hold back the visual document without the text.
	 */
	plugins?: readonly Plugin[];
	/** Your own view of a block type, by its `lang`, in place of the generated form. */
	nodeViews?: Readonly<Record<string, NodeViewConstructor>>;
}

/** The default export of the module that holds a plugin's part of the visual editor. */
export type VisualEditorSetup = (
	context: VisualEditorContext,
) => VisualEditorExtension;

/** The default export of the module that holds a plugin's part of the source editor. */
export type SourceEditorSetup = (context: EditorExtensionContext) => Extension;

/**
 * An extension of the editors. Each part is loaded when an editor of its kind opens, so the other pages do not
 * load it: `{ visual: () => import("./visual.ts") }`.
 */
export interface EditorExtension {
	visual?: () => Promise<{ default: VisualEditorSetup }>;
	source?: () => Promise<{ default: SourceEditorSetup }>;
}
