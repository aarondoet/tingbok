/*
 * A `meeting` block whose meeting is over, as text: the block would plan a protocol for that day. Pure.
 */
import type { DraftBlock } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { dayOf, readDate } from "./dates.ts";
import { m } from "./i18n.gen.js";

/** Text that Markdown and the document format leave as it is. */
const plain = (text: string): string =>
	text.replace(/\s+/g, " ").replace(/[\\`*_[\]{}<>#@|~&!]/g, "\\$&");

/** The text for a block; `undefined` for a meeting still to come, or without a date that can be read. */
export function meetingLine(
	{ data, body }: Pick<DraftBlock, "data" | "body">,
	{ today, locale }: { today: Temporal.PlainDate; locale: string },
): string | undefined {
	const date = readDate(data.date);
	if (date === undefined) return undefined;
	if (Temporal.PlainDate.compare(dayOf(date), today) >= 0) return undefined;
	const when =
		date instanceof Temporal.PlainDate
			? m.meeting_day({ date }, { locale })
			: m.meeting_time({ date }, { locale });
	const parts = [when, data.title, data.location].flatMap((part) =>
		typeof part === "string" && part !== "" ? [plain(part)] : [],
	);
	const url = typeof data.url === "string" ? [`<${data.url}>`] : [];
	const agenda = (Array.isArray(data.agenda) ? data.agenda : []).map(
		(item) => `- ${plain(String(item))}`,
	);
	return [
		`${m.meeting_label({}, { locale })} ${[...parts, ...url].join(", ")}`,
		agenda.join("\n"),
		body.trim(),
	]
		.filter((part) => part !== "")
		.join("\n\n");
}
