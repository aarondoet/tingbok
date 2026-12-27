import type { SurfaceLintData } from "./lint.ts";

/** What a page of this plugin hands to the components others add to a note or replace it with. */
export interface NoteProps {
	noteId: string;
	text: string;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginLintData {
		"example:surface": SurfaceLintData;
	}
	interface PluginSlots {
		"example:surface/note.actions": { noteId: string };
	}
	interface PluginComponents {
		"example:surface/Note": NoteProps;
	}
}
