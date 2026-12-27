/** The block type of the sample: a note with its author. */
export const NOTE_LANG = "surface-note";

/** What the server loads for the view of a note. */
export interface NoteViewData {
	/** The title of the note's protocol, when its reader may see the protocol. */
	title?: string;
}
