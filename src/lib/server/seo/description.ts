/*
 * The generated description of a public protocol (§10.9): built only from the meeting type's name,
 * the date and the public agenda titles, never from body text.
 */
import { m } from "#lib/i18n/generated/messages.js";

export const DESCRIPTION_LIMIT = 160;

/** Cuts a text at a word boundary to at most `limit` characters; an ellipsis marks the cut. */
export function truncateAtWord(text: string, limit: number): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (clean.length <= limit) return clean;
	const room = clean.slice(0, limit - 1);
	// The cut falls between words when the next character already ends one.
	const space = room.lastIndexOf(" ");
	const cut =
		/[\s,;:.]/.test(clean[limit - 1]!) || space <= 0
			? room
			: room.slice(0, space);
	return `${cut.replace(/[\s,;:·.-]+$/, "")}…`;
}

/** "Minutes of <type>, <date> · <n> agenda items: <titles …>", in the served locale, at most 160 characters. */
export function protocolDescription(input: {
	typeName: string;
	date: string;
	agendaTitles: readonly string[];
}): string {
	const { typeName: type, date, agendaTitles } = input;
	if (agendaTitles.length === 0) {
		return truncateAtWord(
			m.seo_protocol_description_empty({ type, date }),
			DESCRIPTION_LIMIT,
		);
	}
	return truncateAtWord(
		m.seo_protocol_description({
			type,
			date,
			count: agendaTitles.length,
			titles: agendaTitles.join(", "),
		}),
		DESCRIPTION_LIMIT,
	);
}
