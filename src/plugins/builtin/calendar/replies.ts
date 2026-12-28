/* The answers to an invitation as text: what somebody answered, and what somebody may choose. */
import { m } from "./i18n.gen.js";
import type { AttendeeReply } from "./types.ts";

const GIVEN = {
	accepted: m.reply_accepted,
	declined: m.reply_declined,
	tentative: m.reply_tentative,
};

/** What an attendee answered, or that they did not yet; in the language of the page, or the given one. */
export const replyText = (
	reply: AttendeeReply | undefined,
	options: { locale?: string } = {},
): string =>
	reply === undefined ? m.reply_none({}, options) : GIVEN[reply]({}, options);

/** The choices, in the order they are offered. */
export const replyChoices = (): { value: AttendeeReply; label: string }[] => [
	{ value: "accepted", label: m.reply_accept() },
	{ value: "tentative", label: m.reply_maybe() },
	{ value: "declined", label: m.reply_decline() },
];
