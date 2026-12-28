/*
 * Writing a text from elsewhere into a protocol of this instance: the numbers of its items, its people and its past
 * meetings only mean something where it comes from. Works on the draft of `ctx.protocols.edit`. Pure.
 */
import type { DraftBlock, DraftId, ProtocolDraft } from "@tingbok/plugin-sdk";
import { withPeople } from "./attendees.ts";

/** A number of an item, such as `M-12`, with its namespace. */
const NUMBER = /^([A-Z]+)-\d+$/;

/** The namespaces whose references are links in the app, so one to nothing would be an error. */
const LINKED = ["M", "T"];

const namespaceOf = (id: string): string | undefined => NUMBER.exec(id)?.[1];

/** The numbers of the items in a text by namespace, each once: what needs a new number here. */
export function itemNumbers(ids: readonly DraftId[]): Map<string, string[]> {
	const items = new Set(
		ids.flatMap(({ id, kind }) => (kind === "item" ? [id] : [])),
	);
	const found = new Map<string, string[]>();
	for (const id of items) {
		const namespace = namespaceOf(id);
		if (namespace === undefined) continue;
		found.set(namespace, [...(found.get(namespace) ?? []), id]);
	}
	return found;
}

/** What a text becomes here. */
export interface Rewrite {
	/** The text as it was, with its front matter. */
	text: string;
	/** The numbers here of the items and people of the import. */
	numbers: ReadonlyMap<string, string>;
	/** The text that stands for a meeting block; `undefined` keeps the block. */
	meetingText(block: DraftBlock): string | undefined;
}

/** Puts a text in the place of the draft's, whose date stays. Answers with the people it had to leave out. */
export function rewrite(
	draft: ProtocolDraft,
	{ text, numbers, meetingText }: Rewrite,
): string[] {
	const { date } = draft.frontMatter;
	draft.setText(text);
	if (draft.frontMatter.date !== date) {
		draft.setFrontMatter("date", date);
		// An end that names its day belongs to the date that stood there.
		const { end } = draft.frontMatter;
		if (typeof end === "string" && end.includes("-")) {
			draft.setFrontMatter("end", undefined);
		}
	}

	// From the last one on, so the positions of the others stay.
	for (const block of draft.blocks("meeting").toReversed()) {
		const written = meetingText(block);
		if (written !== undefined) draft.replaceBlock(block.position, written);
	}

	const names: Record<string, string | null> = {};
	for (const { id, kind } of draft.ids) {
		const namespace = namespaceOf(id);
		if (namespace === undefined) continue;
		const number = numbers.get(id);
		if (number !== undefined) names[id] = number;
		else if (kind === "item" || LINKED.includes(namespace)) names[id] = null;
	}
	draft.renameIds(names);

	const before = draft.frontMatter.attendees;
	const { attendees, leftOut } = withPeople(before, numbers);
	if (JSON.stringify(attendees) !== JSON.stringify(before)) {
		draft.setFrontMatter("attendees", attendees);
	}
	return leftOut;
}
