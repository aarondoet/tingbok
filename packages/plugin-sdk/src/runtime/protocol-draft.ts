/*
 * The draft behind `ctx.protocols.edit`: the operations of `ProtocolDraft` on a Markdown text. How a text is read
 * comes from an engine, so the app (with its parser) and the test kit (with a simple reader) share what an
 * operation does. Every operation works on the text as it is now and reads it again afterwards.
 *
 * Pure: no I/O, no globals.
 */
import {
	type DraftBlock,
	type DraftId,
	type DraftItem,
	type DraftPlace,
	type ProtocolDraft,
	ProtocolDraftError,
} from "../plugin/protocol-writes.ts";

/** An agenda item as an engine reads it, with its offsets in the text. */
export interface DraftSection {
	readonly anchor: string;
	readonly title: string;
	readonly internal: boolean;
	/** The attribute group that ends the heading, such as `{internal}`; empty without one. */
	readonly attributes: string;
	readonly start: number;
	/** The end of the heading; the content follows. */
	readonly headingEnd: number;
	/** The start of the next item, or the end of the text. */
	readonly end: number;
}

/** How the texts are read and written. */
export interface DraftEngine {
	frontMatter(text: string): Readonly<Record<string, unknown>>;
	/** The text with one key of its front matter changed; `undefined` removes the key. */
	withFrontMatter(text: string, key: string, value: unknown): string;
	/** The agenda items in order. */
	sections(text: string): readonly DraftSection[];
	/** The blocks in order, those with an unreadable front matter left out. */
	blocks(text: string): readonly DraftBlock[];
	/** The text with the block at this position of `blocks` changed. */
	withBlock(
		text: string,
		position: number,
		update: Parameters<ProtocolDraft["updateBlock"]>[1],
	): string;
	/** The text with Markdown in the place of the block at this position of `blocks`. */
	withoutBlock(text: string, position: number, markdown: string): string;
	/** The IDs of items and references in order. */
	ids(text: string): readonly DraftId[];
	/** The text with every ID that `names` has given its new one; `null` takes it away. */
	withIds(text: string, names: ReadonlyMap<string, string | null>): string;
	/** The attribute group that ends a heading's text; empty without one. */
	attributesOf(title: string): string;
}

/** What must stay of an item when others change: its title and whether it is internal. */
interface Expected {
	readonly title: string;
	readonly internal: boolean;
}

/** One item's Markdown, with its place in the text it comes from (none for a new one). */
interface Piece extends Expected {
	readonly markdown: string;
	readonly origin?: number;
}

/** A content without blank lines around it. */
function trimmed(content: string): string {
	return content.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

/** An item's Markdown from its heading line and its content. */
function itemMarkdown(heading: string, content: string): string {
	const body = trimmed(content);
	return body === "" ? `${heading}\n` : `${heading}\n\n${body}\n`;
}

/** The text ended by a blank line, unless it is empty. */
function separated(text: string): string {
	if (text === "" || text.endsWith("\n\n")) return text;
	return text.endsWith("\n") ? `${text}\n` : `${text}\n\n`;
}

/**
 * The text of these items after what stands before the first one. Items that followed each other in the source keep
 * what is between them; a blank line separates the others, and a new last item ends with one line break.
 */
function joined(
	before: string,
	pieces: readonly Piece[],
	count: number,
): string {
	const first = pieces[0];
	if (first === undefined) {
		return before.trim() === "" ? "" : `${before.trimEnd()}\n`;
	}
	const parts = [first.origin === 0 ? before : separated(before)];
	pieces.forEach((piece, index) => {
		const next = pieces[index + 1];
		const kept =
			piece.origin !== undefined &&
			(next === undefined
				? piece.origin === count - 1
				: next.origin === piece.origin + 1);
		if (kept) parts.push(piece.markdown);
		else if (next === undefined) parts.push(`${piece.markdown.trimEnd()}\n`);
		else parts.push(separated(piece.markdown));
	});
	return parts.join("");
}

/** A draft of `source`. The draft's `text` is the result once a change is done. */
export function createProtocolDraft(
	engine: DraftEngine,
	source: string,
): ProtocolDraft {
	let text = source;

	const indexOf = (
		sections: readonly DraftSection[],
		anchor: string,
	): number => {
		const index = sections.findIndex((section) => section.anchor === anchor);
		if (index === -1) {
			throw new ProtocolDraftError(
				"agenda-item-not-found",
				`No agenda item has the anchor ${anchor}`,
			);
		}
		return index;
	};
	const piecesOf = (sections: readonly DraftSection[]): Piece[] =>
		sections.map(({ title, internal, start, end }, origin) => ({
			title,
			internal,
			markdown: text.slice(start, end),
			origin,
		}));
	/** Where a place is in a list of anchors. */
	const slotOf = (
		sections: readonly DraftSection[],
		{ before, after }: DraftPlace,
	): number => {
		if (before !== undefined) return indexOf(sections, before);
		if (after !== undefined) return indexOf(sections, after) + 1;
		return sections.length;
	};
	/** The heading line of a title, and what the item is on its own. */
	const headingOf = (title: string): Expected & { heading: string } => {
		const line = title.trim();
		const heading = `## ${line}`;
		const [item, ...more] = engine.sections(`${heading}\n`);
		if (
			line === "" ||
			/[\r\n]/.test(line) ||
			item === undefined ||
			more.length > 0
		) {
			throw new ProtocolDraftError(
				"invalid-input",
				"The title of an agenda item is one line of text",
			);
		}
		return { heading, title: item.title, internal: item.internal };
	};
	/** Takes the new text when its agenda is the expected one and no item lost its `internal`. */
	const accept = (next: string, expected: readonly Expected[]) => {
		const found = engine.sections(next);
		const same =
			found.length === expected.length &&
			found.every((section, index) => {
				const wanted = expected[index]!;
				return (
					section.title === wanted.title &&
					(section.internal || !wanted.internal)
				);
			});
		if (!same) {
			throw new ProtocolDraftError(
				"append-changes-agenda",
				"The text would change other agenda items than the call names",
			);
		}
		text = next;
	};
	const requireBlock = (position: number) => {
		if (engine.blocks(text)[position] === undefined) {
			throw new ProtocolDraftError(
				"invalid-input",
				`The text has no block ${position}`,
			);
		}
	};
	/** Writes the items in a new order or number. */
	const rebuild = (
		sections: readonly DraftSection[],
		pieces: readonly Piece[],
	) => {
		const before = text.slice(0, sections[0]?.start ?? text.length);
		accept(joined(before, pieces, sections.length), pieces);
	};

	return {
		get text() {
			return text;
		},
		setText(markdown) {
			text = markdown;
		},
		get frontMatter() {
			return engine.frontMatter(text);
		},
		setFrontMatter(key, value) {
			text = engine.withFrontMatter(text, key, value);
		},
		get agenda(): readonly DraftItem[] {
			return engine
				.sections(text)
				.map(({ anchor, title, internal, headingEnd, end }) => ({
					anchor,
					title,
					internal,
					content: trimmed(text.slice(headingEnd, end)),
				}));
		},
		addItem({ title, content = "", ...place }) {
			const sections = engine.sections(text);
			const { heading, ...item } = headingOf(title);
			const pieces = piecesOf(sections);
			pieces.splice(slotOf(sections, place), 0, {
				...item,
				markdown: itemMarkdown(heading, content),
			});
			rebuild(sections, pieces);
		},
		updateItem(anchor, change) {
			const sections = engine.sections(text);
			const index = indexOf(sections, anchor);
			const section = sections[index]!;
			let heading = text.slice(section.start, section.headingEnd);
			const expected: Expected[] = [...sections];
			if (change.title !== undefined) {
				const own = engine.attributesOf(change.title.trim());
				const kept =
					own === "" && section.attributes !== ""
						? `${change.title.trim()} ${section.attributes}`
						: change.title;
				const next = headingOf(kept);
				heading = next.heading;
				expected[index] = {
					title: next.title,
					// An item inside a larger internal part stays internal whatever its own heading says.
					internal: next.internal,
				};
			}
			const last = index === sections.length - 1;
			const rest =
				change.content === undefined
					? text.slice(section.headingEnd, section.end)
					: `${itemMarkdown("", change.content)}${last ? "" : "\n"}`;
			accept(
				text.slice(0, section.start) + heading + rest + text.slice(section.end),
				expected,
			);
		},
		moveItem(anchor, place) {
			const sections = engine.sections(text);
			const from = indexOf(sections, anchor);
			const slot = slotOf(sections, place);
			// Before or after itself, or where it already is.
			if (slot === from || slot === from + 1) return;
			const pieces = piecesOf(sections);
			const [piece] = pieces.splice(from, 1);
			pieces.splice(slot > from ? slot - 1 : slot, 0, piece!);
			rebuild(sections, pieces);
		},
		removeItem(anchor) {
			const sections = engine.sections(text);
			const index = indexOf(sections, anchor);
			rebuild(
				sections,
				piecesOf(sections).filter((_, position) => position !== index),
			);
		},
		blocks(lang) {
			const all = engine.blocks(text);
			return lang === undefined
				? all
				: all.filter((block) => block.lang === lang);
		},
		updateBlock(position, update) {
			requireBlock(position);
			accept(engine.withBlock(text, position, update), engine.sections(text));
		},
		replaceBlock(position, markdown) {
			requireBlock(position);
			accept(
				engine.withoutBlock(text, position, markdown),
				engine.sections(text),
			);
		},
		get ids() {
			return engine.ids(text);
		},
		renameIds(names) {
			text = engine.withIds(text, new Map(Object.entries(names)));
		},
	};
}
