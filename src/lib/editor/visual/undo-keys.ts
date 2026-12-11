/*
 * The visual editor's undo keys: Mod-Z undoes and Mod-Shift-Z (and Mod-Y) redoes this client's edits.
 * They drive the bridge's undo manager, the stack the source editor's keys use too (ADR 0051), so the
 * browser's own undo never runs on the view.
 */
import { keymap } from "@tiptap/pm/keymap";
import type { Plugin } from "@tiptap/pm/state";
import type { VisualBridge } from "../bridge/bridge.ts";

/** The plugin that binds the undo keys of the visual editor to `bridge`'s undo manager. */
export function undoKeymap(bridge: VisualBridge): Plugin {
	return keymap({
		"Mod-z": () => {
			bridge.undo();
			return true;
		},
		"Mod-Shift-z": () => {
			bridge.redo();
			return true;
		},
		"Mod-y": () => {
			bridge.redo();
			return true;
		},
	});
}
