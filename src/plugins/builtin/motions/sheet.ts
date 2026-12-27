/*
 * The decision sheet of one motion: the head above its text, in a protocol's PDF, a single block's export
 * and the file stored at publish. The host sanitises the HTML again; every value is escaped here all the same.
 */
import type { MotionState } from "./model.ts";
import { m } from "./i18n.gen.js";
import { statusLabel, votesText } from "./labels.ts";

export const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (found) => `&#${found.charCodeAt(0)};`);

export interface SheetHead {
	id?: string;
	state: Pick<MotionState, "status" | "rationale" | "votes" | "proposers">;
	/** The category's label, when the motion has one. */
	category?: string;
	/** The proposers as the sheet names them. */
	proposers: readonly string[];
}

export function sheetHead({
	id,
	state,
	category,
	proposers,
}: SheetHead): string {
	const facts = [
		statusLabel(state.status),
		...(state.votes === undefined ? [] : [votesText(state.votes)]),
		...(category === undefined ? [] : [category]),
	];
	const title = id === undefined ? "" : `<strong>${escapeHtml(id)}</strong> `;
	const proposed =
		proposers.length === 0
			? ""
			: `<p>${escapeHtml(m.proposed_by({ names: proposers.join(", ") }))}</p>`;
	const rationale =
		state.rationale === undefined
			? ""
			: `<p>${escapeHtml(m.rationale({ text: state.rationale }))}</p>`;
	return `<p>${title}${escapeHtml(facts.join(" · "))}</p>${rationale}${proposed}`;
}

/** A whole page for a stored sheet, the text as plain paragraphs. */
export const sheetPage = (head: SheetHead, body: string): string =>
	`${sheetHead(head)}${body
		.split(/\n{2,}/)
		.filter((part) => part.trim() !== "")
		.map((part) => `<p>${escapeHtml(part).replaceAll("\n", "<br>")}</p>`)
		.join("")}`;
