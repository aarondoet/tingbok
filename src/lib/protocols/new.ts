/*
 * The pure parts of creating a protocol (P6-4): its slug and the Markdown a new protocol starts with.
 * The server module writes the result in one transaction; nothing here reads the database or a clock.
 */
import { Temporal } from "#lib/time/temporal.ts";

/** One agenda item of a meeting type, as the type stores it (`{ title, content? }`). */
export type StartingAgendaItem = { title: string; content?: string };

/** The meeting type's values that the new protocol's front matter and agenda need. */
export type StartingType = {
	shortName: string;
	defaultStartTime?: Temporal.PlainTime | null;
	defaultDuration?: Temporal.Duration | null;
	agendaStart: readonly StartingAgendaItem[];
	agendaEnd: readonly StartingAgendaItem[];
};

/** The slug of a protocol: `<lower(short name)>-<YYYY-MM-DD>`, with a collision number from `-2` on. */
export function slugBase(shortName: string, date: Temporal.PlainDate): string {
	return `${shortName.toLowerCase()}-${date.toString()}`;
}

/**
 * The first free slug of a base: the base itself, then `base-2`, `base-3`, and so on. `taken` holds
 * the slugs that exist; the caller reads them inside the transaction that inserts the protocol.
 */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
	if (!taken.has(base)) return base;
	let n = 2;
	while (taken.has(`${base}-${n}`)) n += 1;
	return `${base}-${n}`;
}

/**
 * The front matter of a new protocol. The date is `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` when the type
 * has a default start time. The end follows the default duration: `HH:mm` on the same day, a full
 * date and time when the meeting runs past midnight. Without a start time there is no end.
 */
export function frontMatterOf(
	date: Temporal.PlainDate,
	type: Pick<StartingType, "defaultStartTime" | "defaultDuration">,
): string {
	const lines = ["---"];
	if (!type.defaultStartTime) {
		lines.push(`date: ${date.toString()}`);
		lines.push("---");
		return lines.join("\n");
	}
	const start = date.toPlainDateTime(type.defaultStartTime);
	lines.push(
		`date: ${start.toString({ smallestUnit: "minute" }).replace("T", " ")}`,
	);
	if (type.defaultDuration) {
		const end = start.add(type.defaultDuration);
		const sameDay = end.toPlainDate().equals(date);
		const text = end.toString({ smallestUnit: "minute" }).replace("T", " ");
		lines.push(
			`end: ${sameDay ? end.toPlainTime().toString({ smallestUnit: "minute" }) : text}`,
		);
	}
	lines.push("---");
	return lines.join("\n");
}

/** A section of the agenda: its `##` heading and the item's content, if it has any. */
function agendaLines(items: readonly StartingAgendaItem[]): string[] {
	return items.flatMap((item) => {
		const lines = [`## ${item.title}`, ""];
		if (item.content?.trim()) lines.push(item.content.trim(), "");
		return lines;
	});
}

/**
 * The Markdown a new protocol starts with: the front matter, the type's agenda before the meeting, a
 * free area for the protocol's own text, and the type's agenda after it. The free area is one empty line.
 */
export function startingMarkdown(
	date: Temporal.PlainDate,
	type: StartingType,
): string {
	const lines = [
		frontMatterOf(date, type),
		"",
		...agendaLines(type.agendaStart),
		"",
		...agendaLines(type.agendaEnd),
	];
	return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

/** The front-matter keys a plugin may claim: a lowercase name, and never the core keys `date` and `end`. */
const CLAIMED_KEY = /^[a-z][a-zA-Z0-9_-]*$/;

/**
 * The starting text of a planned protocol a plugin creates (P8-8): the front matter with the date (a date, or a
 * date and a time) and the claimed keys, then the given text, or else the type's agenda before the meeting, the
 * meeting's agenda items, a free area, and the type's agenda after it. Pure, like `startingMarkdown`.
 */
export function plannedMarkdown(
	type: Pick<StartingType, "agendaStart" | "agendaEnd">,
	planned: {
		date: Temporal.PlainDate | Temporal.PlainDateTime;
		frontMatter: Readonly<Record<string, unknown>>;
		agenda: readonly string[];
		markdown?: string;
	},
): string {
	const dateText =
		planned.date instanceof Temporal.PlainDateTime
			? planned.date.toString({ smallestUnit: "minute" }).replace("T", " ")
			: planned.date.toString();
	const claimed = Object.entries(planned.frontMatter).flatMap(
		([key, value]) => {
			if (value === undefined) return [];
			if (!CLAIMED_KEY.test(key) || key === "date" || key === "end") {
				throw new Error(`The front-matter key ${key} cannot be claimed`);
			}
			// JSON is YAML, whatever the value holds.
			return `${key}: ${JSON.stringify(value)}`;
		},
	);
	const lines = [
		"---",
		`date: ${dateText}`,
		...claimed,
		"---",
		"",
		...(planned.markdown === undefined
			? [
					...agendaLines(type.agendaStart),
					...agendaLines(planned.agenda.map((title) => ({ title }))),
					...agendaLines(type.agendaEnd),
				]
			: [planned.markdown.replace(/^\n+/, "")]),
	];
	return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}
