/*
 * The texts of the messages. What leaves the app is written here: titles of the public version without the people in
 * them, in the language of the channel. Slack and the services that copy its format read `<…>` as a link or a call
 * to everybody, and not all of them undo an escape, so the brackets are replaced by others that look alike.
 */
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";

/** The longest title a message quotes. */
export const TITLE_MAX = 200;

/** A text whose characters mean nothing to a chat service. */
export const plain = (text: string): string =>
	text.replaceAll("<", "‹").replaceAll(">", "›");

/** The first line of a text without mentions and mail addresses; `undefined` when nothing is left to quote. */
export function titleOf(text: string): string | undefined {
	const line = text
		.split("\n")
		.map((part) => part.trim())
		.find((part) => part !== "");
	if (line === undefined) return undefined;
	const nameless = plain(line).replace(/\S*@\S+/g, "…");
	if (!/[\p{L}\p{N}]/u.test(nameless)) return undefined;
	return nameless.length > TITLE_MAX
		? `${nameless.slice(0, TITLE_MAX - 1).trimEnd()}…`
		: nameless;
}

/** A meeting as a message names it. */
export type Meeting = {
	type: string;
	date: Temporal.PlainDate | Temporal.PlainDateTime;
	url: string;
};

/** Writes what happened in the language it is given, with the meeting it is about. */
export type Say = (meeting: string, options: { locale: string }) => string;

/** A whole message: what happened, and the link to the protocol. */
export function messageText(
	{ type, date, url }: Meeting,
	locale: string,
	say: Say,
): string {
	const options = { locale };
	const named = { type: plain(type), date };
	const meeting =
		"hour" in date
			? m.meeting_time(named, options)
			: m.meeting_day(named, options);
	return `${say(meeting, options)}\n${url}`;
}

/** `M-12 “Buy ten chairs”`, or only the number. */
function item(id: string, text: string, options: { locale: string }): string {
	const title = titleOf(text);
	return title === undefined ? id : m.item({ id, title }, options);
}

export const sayPublished: Say = (meeting, options) =>
	m.say_published({ meeting }, options);

export const sayApproved: Say = (meeting, options) =>
	m.say_approved({ meeting }, options);

export const sayDecided =
	(motion: {
		id: string;
		text: string;
		status: "accepted" | "declined";
	}): Say =>
	(meeting, options) => {
		const say = motion.status === "accepted" ? m.say_accepted : m.say_declined;
		return say(
			{ meeting, motion: item(motion.id, motion.text, options) },
			options,
		);
	};

export const sayAssigned =
	(todo: { id: string; text: string }): Say =>
	(meeting, options) =>
		m.say_assigned(
			{ meeting, todo: item(todo.id, todo.text, options) },
			options,
		);

/** The text of a rule, or the standard reminder. */
export const sayRule =
	(text: string | undefined): Say =>
	(meeting, options) =>
		text === undefined || text === ""
			? m.say_reminder({ meeting }, options)
			: m.say_own({ meeting, text: plain(text) }, options);
