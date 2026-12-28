/*
 * What a plugin's code may change about protocols (`ctx.protocols`): the declaration of the changes it makes
 * at system level, and the draft of a text that `ctx.protocols.edit` passes to a change.
 */

/**
 * A kind of change to protocols that a plugin makes at system level (`protocolAccess` in its manifest):
 * `edit` their text, `create` protocols and delete planned ones, change where they are in their `lifecycle`
 * (start, compile, reopen, publish, unpublish), or add and remove their `attachments`.
 */
export type ProtocolAccessRight =
	"edit" | "create" | "lifecycle" | "attachments";

/** Every kind of change, in the order admins see them. */
export const PROTOCOL_ACCESS_RIGHTS: readonly ProtocolAccessRight[] = [
	"edit",
	"create",
	"lifecycle",
	"attachments",
];

/** An agenda item of a draft: a level-2 heading and what stands below it, up to the next one. */
export interface DraftItem {
	/** Names the item in this draft. A change of the agenda may give items new anchors: read `agenda` again. */
	readonly anchor: string;
	/** The heading's own text, also of an internal item. */
	readonly title: string;
	readonly internal: boolean;
	/** The Markdown below the heading. */
	readonly content: string;
}

/** A block of a draft, of any plugin's type. */
export interface DraftBlock {
	/** The block's place among the blocks of the text, from 0. It names the block in `updateBlock`. */
	readonly position: number;
	/** The block type's own name, also when the text uses an alias. */
	readonly lang: string;
	readonly internal: boolean;
	readonly data: Readonly<Record<string, unknown>>;
	readonly body: string;
}

/**
 * An ID in a draft, such as `M-12`: of an `item`, which is a block (the `id` of its front matter) or a task line
 * (`{#T-4}`), or in a `reference` to one, `[[M-12]]`. A reference names whatever stands between its brackets.
 */
export interface DraftId {
	readonly id: string;
	readonly kind: "item" | "reference";
}

/** Where an agenda item goes: before or after another one, or at the end when neither is given. */
export type DraftPlace =
	| { readonly before: string; readonly after?: undefined }
	| { readonly after: string; readonly before?: undefined }
	| { readonly before?: undefined; readonly after?: undefined };

/**
 * The text of a protocol while `ctx.protocols.edit` changes it. Every property shows the text as the calls before
 * left it, internal parts included. Titles and contents are Markdown in the document format.
 *
 * A call that would add, swallow or reorder other agenda items than it names, or make an internal item public, is
 * refused with a `ProtocolDraftError` (`append-changes-agenda`), such as a content with an open code fence.
 */
export interface ProtocolDraft {
	/** The whole Markdown source, with its front matter. */
	readonly text: string;
	/** Replaces the whole text. Nothing about its structure is checked but the nesting of blocks. */
	setText(markdown: string): void;
	/** The leading front matter; empty when there is none or it cannot be read. */
	readonly frontMatter: Readonly<Record<string, unknown>>;
	/** Writes one key of the front matter; `undefined` removes it. Comments and the order of the keys stay. */
	setFrontMatter(key: string, value: unknown): void;
	readonly agenda: readonly DraftItem[];
	/** Adds an agenda item. A title may carry attributes, as in `Staff {internal title="Personnel matter"}`. */
	addItem(
		item: { readonly title: string; readonly content?: string } & DraftPlace,
	): void;
	/**
	 * Changes the title or the content of an item. A new title keeps the attributes of the heading, `{internal}`
	 * among them, unless it carries attributes of its own.
	 */
	updateItem(
		anchor: string,
		change: { readonly title?: string; readonly content?: string },
	): void;
	/** Moves an item with its content. */
	moveItem(anchor: string, place: DraftPlace): void;
	/** Removes an item with its content. */
	removeItem(anchor: string): void;
	/**
	 * The blocks of the text, in order, also those inside internal parts; with `lang`, those of one type. A block
	 * whose front matter cannot be read is left out.
	 */
	blocks(lang?: string): readonly DraftBlock[];
	/** Writes a block: its whole front matter and its body. A field left out keeps its value. */
	updateBlock(
		position: number,
		update: {
			readonly data?: Readonly<Record<string, unknown>>;
			readonly body?: string;
		},
	): void;
	/** Puts Markdown in the place of a block, or takes the block away with an empty text. */
	replaceBlock(position: number, markdown: string): void;
	/**
	 * The IDs that stand in the text, in order (an item before what it contains), each as often as it does, also
	 * those inside internal parts. The IDs
	 * of people in the front matter are not among them. A block whose front matter cannot be read is left out.
	 */
	readonly ids: readonly DraftId[];
	/**
	 * Gives items other IDs, and the references to them with them: every ID that is a key of `names` becomes its
	 * value, all at once, so two IDs can change places. With `null` an item loses its ID, so that the next compile
	 * gives it a new one, and a reference becomes the plain text between its brackets. New IDs come from
	 * `ctx.protocols.issueIds`.
	 */
	renameIds(names: Readonly<Record<string, string | null>>): void;
}

/** Why a draft refused a call. */
export type ProtocolDraftProblem =
	/** No agenda item has this anchor. */
	| "agenda-item-not-found"
	/** The text would change the agenda beyond what the call names. */
	| "append-changes-agenda"
	/** A title that is not one line of text, or a block that does not exist. */
	| "invalid-input";

/** A call on a `ProtocolDraft` that was refused. Uncaught, it ends the whole edit, and nothing is written. */
export class ProtocolDraftError extends Error {
	override name = "ProtocolDraftError";
	readonly code: ProtocolDraftProblem;

	constructor(code: ProtocolDraftProblem, message: string) {
		super(message);
		this.code = code;
	}
}
