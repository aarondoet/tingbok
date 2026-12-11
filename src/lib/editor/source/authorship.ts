/*
 * Authorship in the source editor: the current text, coloured and underlined by who wrote it. Each
 * author gets one of six styles (a colour and an underline pattern), so the authors are told apart
 * without colour alone; the legend lists them by name, and every span's tooltip names its author and
 * time. The spans come from the server's blame, as they were when they were loaded; the marks follow
 * the edits made since.
 */
import { type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import type { Temporal } from "#lib/time/temporal.ts";
import { type MessageContext, messageText } from "./messages.ts";

/** A run of the current text with its author's label and the time it was written. */
export type AuthorSpan = {
	text: string;
	author: string;
	at: Temporal.Instant | null;
};

/** The number of author styles (colour and underline pattern) the CSS defines. */
export const AUTHOR_STYLES = 6;

/** The CSS class of an author's style: the same author always gets the same one. */
export function authorClassOf(author: string): string {
	let hash = 0;
	for (const character of author) {
		hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
	}
	return `cm-author cm-author-${hash % AUTHOR_STYLES}`;
}

/** The authors in the order they first appear, with their style, for the legend. */
export function authorLegend(
	spans: readonly AuthorSpan[],
): { author: string; className: string }[] {
	const seen = new Set<string>();
	const legend: { author: string; className: string }[] = [];
	for (const { author } of spans) {
		if (seen.has(author)) continue;
		seen.add(author);
		legend.push({ author, className: authorClassOf(author) });
	}
	return legend;
}

/** Where each span lies in a text of `length` characters: spans are consecutive, clamped to the text. */
export function authorRanges(
	spans: readonly AuthorSpan[],
	length: number,
): { from: number; to: number; span: AuthorSpan }[] {
	const ranges: { from: number; to: number; span: AuthorSpan }[] = [];
	let from = 0;
	for (const span of spans) {
		const to = Math.min(from + span.text.length, length);
		if (to > from) ranges.push({ from, to, span });
		from = to;
	}
	return ranges;
}

/** The tooltip of a span: its author and the time, or that the time is not known. */
function titleOf(span: AuthorSpan, context: MessageContext): string {
	return span.at === null
		? messageText("source_editor_authored_unknown", context)
		: messageText("source_editor_authored_by", context, {
				author: span.author,
				at: span.at,
			});
}

/** The marks of the spans on a text of `length` characters, with the tooltips in the given context. */
export function authorshipMarks(
	spans: readonly AuthorSpan[],
	length: number,
	context: MessageContext,
): DecorationSet {
	return Decoration.set(
		authorRanges(spans, length).map(({ from, to, span }) =>
			Decoration.mark({
				class: authorClassOf(span.author),
				attributes: { title: titleOf(span, context) },
			}).range(from, to),
		),
		true,
	);
}

/** Replaces the authorship marks; `null` hides them. */
export const setAuthorship = StateEffect.define<DecorationSet | null>();

const authorshipField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(marks, transaction) {
		let next = marks.map(transaction.changes);
		for (const effect of transaction.effects) {
			if (effect.is(setAuthorship)) next = effect.value ?? Decoration.none;
		}
		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

/** The authorship marks of the editor. */
export function authorshipExtension(): Extension {
	return authorshipField;
}
