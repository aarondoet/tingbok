/* A date to choose in words, for the pages, the mails and the export. */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import type { PollOption } from "./types.ts";

/** A date with its end, when it has one. */
export function slotText(
	{ start, end }: PollOption,
	options: { locale?: string } = {},
): string {
	const from = Temporal.PlainDateTime.from(start!);
	if (end === undefined) return m.slot({ start: from }, options);
	const until = Temporal.PlainDateTime.from(end);
	return from.toPlainDate().equals(until.toPlainDate())
		? m.slot_until({ start: from, end: until }, options)
		: m.slot_over({ start: from, end: until }, options);
}
