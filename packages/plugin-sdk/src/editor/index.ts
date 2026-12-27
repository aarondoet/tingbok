/**
 * The editor libraries of the host, for the modules a plugin gives to `ctx.ui.editor.extension`. Import them from
 * here and not from their packages: ProseMirror and CodeMirror compare classes, so a second copy of them in a
 * plugin would not work. Never import this entry in `client.ts` itself, which every page loads.
 *
 * ```ts
 * import { type VisualEditorSetup, pmState, pmView } from "@tingbok/plugin-sdk/editor";
 * ```
 */
export * as cmAutocomplete from "@codemirror/autocomplete";
export * as cmCommands from "@codemirror/commands";
export * as cmLanguage from "@codemirror/language";
export * as cmLint from "@codemirror/lint";
export * as cmState from "@codemirror/state";
export * as cmView from "@codemirror/view";
export * as pmCommands from "@tiptap/pm/commands";
export * as pmInputRules from "@tiptap/pm/inputrules";
export * as pmKeymap from "@tiptap/pm/keymap";
export * as pmModel from "@tiptap/pm/model";
export * as pmState from "@tiptap/pm/state";
export * as pmTransform from "@tiptap/pm/transform";
export * as pmView from "@tiptap/pm/view";
export type * from "./types.ts";
