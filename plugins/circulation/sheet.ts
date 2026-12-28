/*
 * The head of a record in a PDF: what the block says about the resolution, above its text. The host sanitises the HTML
 * again; every value is escaped here all the same.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { resultText, votesText } from "./labels.ts";
import type { RecordData } from "./record.ts";

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};
const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

/** The facts of a record in the reader's language, one line each. The page and the PDF show the same. */
export function recordFacts(data: RecordData): string[] {
	const facts: string[] = [];
	if (data.result !== undefined) {
		facts.push(
			data.date === undefined
				? resultText(data.result)
				: m.record_result({
						result: resultText(data.result),
						date: Temporal.PlainDate.from(data.date),
					}),
		);
	}
	if (data.votes !== undefined) facts.push(votesText(data.votes));
	if (data.weightedVotes !== undefined) {
		facts.push(m.record_weighted({ votes: votesText(data.weightedVotes) }));
	}
	if (data.byLink !== undefined) {
		facts.push(m.record_by_link({ count: data.byLink }));
	}
	for (const [option, label] of [
		["for", m.record_for],
		["against", m.record_against],
		["abstain", m.record_abstain],
	] as const) {
		const names = data.voters?.[option] ?? [];
		if (names.length > 0) facts.push(label({ names: names.join(", ") }));
	}
	if (data.motion !== undefined) {
		facts.push(m.record_motion({ id: data.motion }));
	}
	return facts;
}

export const recordHead = (data: RecordData): string =>
	[
		`<p><strong>${escapeHtml([data.resolution, data.title ?? ""].join(" ").trim())}</strong></p>`,
		...recordFacts(data).map((fact) => `<p>${escapeHtml(fact)}</p>`),
	].join("");
