/*
 * The shorthand expander: a one-line abbreviation (`todo Send minutes @anna due:fri #board`) becomes
 * the canonical node of its block type, or a task line, and its canonical text. The abbreviation is
 * replaced on expansion and never reaches the file.
 *
 * Tokens of the first line, after the type name:
 * - `#tag` adds to `tags`; `@name` writes the field the abbreviation declares as `mention`;
 * - `key:value` sets a schema field (quoted values keep their spaces; a list splits on commas);
 * - an enum word sets the field its `enums` entry names, to the word;
 * - a positional pattern the plugin declares sets its field, through the field's resolver;
 * - a time of day (`18:00`) completes the datetime field the abbreviation names as `timeField`;
 * - any other word is free text, which becomes the body. Text after `: ` is body, and the lines
 *   after the first are appended to it. A `?` after the type name sets the status `waiting`.
 *
 * Date fields resolve with the core date resolver (`YYYY-MM-DD`, `today`, `tomorrow`, a weekday in
 * English or the locale, `+<n>d|w|m`, and `D.M.` in the locale's order) against the clock in the
 * context, in its zone. A value is validated by the type's schema; an unknown key is a warning and
 * is dropped, and a failure returns its reason. Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type {
	ExpandContext,
	Abbreviation,
	SyntaxContribution,
	SyntaxNode,
	SyntaxRoot,
} from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import * as v from "valibot";
import { Document } from "yaml";
import { Temporal } from "#lib/time/temporal.ts";
import { parse } from "./parse.ts";
import type { SyntaxRegistry } from "./registry.ts";
import { serialize } from "./serialize.ts";

/** A message key and the values it takes: a warning or a reason, shown to the author. */
export interface ExpandMessage {
	key: string;
	inputs: Record<string, unknown>;
}

/** A value the expander converted (a date, a relative or locale-dependent value), for the ghost preview. */
export interface ResolvedValue {
	field: string;
	raw: string;
	value: string;
}

export type ExpandResult =
	| {
			ok: true;
			node: SyntaxNode;
			/** The canonical text of the node: the serializer's output. */
			text: string;
			resolved: ResolvedValue[];
			warnings: ExpandMessage[];
	  }
	| { ok: false; reason: ExpandMessage };

/** Raised inside the expander when the line cannot be expanded; `expand` turns it into a reason. */
class ExpandFailure extends Error {
	readonly reason: ExpandMessage;

	constructor(reason: ExpandMessage) {
		super(reason.key);
		this.name = "ExpandFailure";
		this.reason = reason;
	}
}

/** The schema of a field, as Valibot describes it: enough to tell a date, a list and a text. */
interface SchemaLike {
	type: string;
	wrapped?: SchemaLike;
	options?: SchemaLike[];
	/** The class of an `instance` schema (Valibot's `class` property). */
	class?: unknown;
	entries?: Record<string, SchemaLike>;
}

type Kind = "date" | "datetime" | "list" | "text";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_SPACE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const TIME_OF_DAY = /^(\d{1,2}):(\d{2})$/;
const KEY_VALUE = /^([A-Za-z][\w-]*):(.*)$/;
const TAG = /^#(\S+)$/;
const MENTION = /^@(\S+)$/;
const RELATIVE = /^\+(\d{1,4})([dwm])$/;
const DAY_MONTH = /^(\d{1,2})\.(\d{1,2})\.$/;

/** The field a date token belongs to, and the value it takes: a text, a list, or a converted date. */
function kindOf(schema: SchemaLike): Kind {
	let current = schema;
	while (current.type === "optional") {
		current = current.wrapped as SchemaLike;
	}
	if (current.type === "array") {
		return "list";
	}
	if (current.type === "union") {
		const references = (current.options as SchemaLike[])
			.filter((option) => option.type === "instance")
			.map((option) => option.class);
		if (references.includes(Temporal.PlainDate)) {
			return "date";
		}
		if (references.includes(Temporal.PlainDateTime)) {
			return "datetime";
		}
	}
	return "text";
}

/** Splits a text at its first `: ` outside quotes: the head before it, and the body after it, if any. */
function splitAtColon(text: string): { head: string; body?: string } {
	let quoted = false;
	for (let index = 0; index < text.length; index++) {
		const char = text.charAt(index);
		if (char === '"') {
			quoted = !quoted;
		} else if (!quoted && char === ":" && text.charAt(index + 1) === " ") {
			return { head: text.slice(0, index), body: text.slice(index + 2) };
		}
	}
	return { head: text };
}

/** Splits a head into its whitespace-separated tokens; a quoted part keeps its spaces. */
function tokensOf(head: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quoted = false;
	for (const char of head) {
		if (char === '"') {
			quoted = !quoted;
			current += char;
		} else if (!quoted && /\s/.test(char)) {
			if (current !== "") {
				tokens.push(current);
			}
			current = "";
		} else {
			current += char;
		}
	}
	if (current !== "") {
		tokens.push(current);
	}
	return tokens;
}

/** A value without its quotes, and whether it had them. */
function unquote(value: string): { text: string; quoted: boolean } {
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return { text: value.slice(1, -1), quoted: true };
	}
	return { text: value, quoted: false };
}

/** The canonical text of one value: a date, a wall-clock date-time (`YYYY-MM-DD HH:mm`) or a text. */
function scalarText(value: unknown): string {
	if (value instanceof Temporal.PlainDate) {
		return value.toString();
	}
	if (value instanceof Temporal.PlainDateTime) {
		const time = value.toPlainTime().toString({ smallestUnit: "minute" });
		return `${value.toPlainDate().toString()} ${time}`;
	}
	return String(value);
}

/** The canonical value of a field: a text, or the texts of a list. */
function canonicalValue(value: unknown): string | string[] {
	return Array.isArray(value)
		? value.map((item) => scalarText(item))
		: scalarText(value);
}

/** Whether a Valibot object schema lists its fields (its `entries`). */
function entriesOf(schema: SchemaLike): Record<string, SchemaLike> {
	return schema.entries ?? {};
}

/** Whether a month comes first in the locale's numeric date form (`12/31` in `en`, `31.12.` in `de`). */
function monthFirst(locale: string): boolean {
	const sample = Temporal.PlainDate.from("2026-12-31").toLocaleString(locale, {
		month: "numeric",
		day: "numeric",
	});
	return sample.indexOf("12") < sample.indexOf("31");
}

/** A weekday name (short or long, in the locale and in English, lowercase, without a dot) → day of the week. */
function weekdayNames(locale: string, today: Temporal.PlainDate) {
	const names = new Map<string, number>();
	for (const language of [locale, "en-US"]) {
		for (let offset = 0; offset < 7; offset++) {
			const day = today.add({ days: offset });
			for (const weekday of ["short", "long"] as const) {
				const name = day
					.toLocaleString(language, { weekday })
					.toLowerCase()
					.replace(/\.$/, "")
					.trim();
				names.set(name, day.dayOfWeek);
			}
		}
	}
	return names;
}

/** The first date on or after today with the given month and day, if one exists within eight years. */
function nextOccurrence(
	month: number,
	day: number,
	today: Temporal.PlainDate,
): string | undefined {
	for (let year = today.year; year <= today.year + 8; year++) {
		let candidate: Temporal.PlainDate;
		try {
			candidate = Temporal.PlainDate.from(
				{ year, month, day },
				{ overflow: "reject" },
			);
		} catch {
			continue;
		}
		if (Temporal.PlainDate.compare(candidate, today) >= 0) {
			return candidate.toString();
		}
	}
	return undefined;
}

/**
 * The core date resolver: the value of a date field as an ISO date, against the clock in the
 * context. `undefined` when the text is none of the forms, or the date does not exist.
 */
export function resolveDate(
	raw: string,
	ctx: Pick<ExpandContext, "locale" | "timeZone" | "now">,
): string | undefined {
	const today = ctx.now.toZonedDateTimeISO(ctx.timeZone).toPlainDate();
	const lower = raw.toLowerCase();
	if (DATE_TIME_SPACE.test(raw)) {
		try {
			return scalarText(Temporal.PlainDateTime.from(raw.replace(" ", "T")));
		} catch {
			return undefined;
		}
	}
	if (DATE_ONLY.test(raw)) {
		try {
			return Temporal.PlainDate.from(raw).toString();
		} catch {
			return undefined;
		}
	}
	if (lower === "today") {
		return today.toString();
	}
	if (lower === "tomorrow") {
		return today.add({ days: 1 }).toString();
	}
	const relative = RELATIVE.exec(lower);
	if (relative !== null) {
		const count = Number(relative[1] as string);
		const unit = relative[2] as string;
		const span =
			unit === "m"
				? { months: count }
				: { days: unit === "w" ? count * 7 : count };
		return today.add(span).toString();
	}
	const weekday = weekdayNames(ctx.locale, today).get(lower);
	if (weekday !== undefined) {
		const ahead = (weekday - today.dayOfWeek + 7) % 7;
		return today.add({ days: ahead === 0 ? 7 : ahead }).toString();
	}
	const dayMonth = DAY_MONTH.exec(raw);
	if (dayMonth !== null) {
		const first = Number(dayMonth[1]);
		const second = Number(dayMonth[2]);
		return monthFirst(ctx.locale)
			? nextOccurrence(first, second, today)
			: nextOccurrence(second, first, today);
	}
	return undefined;
}

/** The message a failed expansion shows, naming the first problem of a line. */
function fail(key: string, inputs: Record<string, unknown>): never {
	throw new ExpandFailure({ key, inputs });
}

/**
 * Expands one line of shorthand. Pure: the same line, registry and context always give the same
 * result. Warnings come with a result; a failure is a reason and leaves the text as it was.
 */
export function expand(
	line: string,
	registry: SyntaxRegistry,
	ctx: ExpandContext,
): ExpandResult {
	try {
		return { ok: true, ...build(line, registry, ctx) };
	} catch (error) {
		if (error instanceof ExpandFailure) {
			return { ok: false, reason: error.reason };
		}
		throw error;
	}
}

/** The expansion of a line that passed every check: the node, its text, and what was resolved and warned. */
function build(line: string, registry: SyntaxRegistry, ctx: ExpandContext) {
	const [first = "", ...rest] = line.split("\n");
	const { head, body: colonBody } = splitAtColon(first);
	const [nameWord = "", ...tokens] = tokensOf(head);
	const waiting = nameWord.endsWith("?");
	const name = waiting ? nameWord.slice(0, -1) : nameWord;
	const registration = registry.abbreviationFor(name);
	if (registration === undefined) {
		fail("expand_unknown_type", { name });
	}
	const { contribution, pluginId } = registration;
	const abbreviation = contribution.abbreviation as Abbreviation;
	const schema = contribution.schema as unknown as SchemaLike | undefined;
	if (schema === undefined) {
		fail("expand_unknown_type", { name });
	}
	const entries = entriesOf(schema);
	const warnings: ExpandMessage[] = [];
	const resolved: ResolvedValue[] = [];
	const values = new Map<string, unknown>();
	const free: string[] = [];
	let pendingTime: string | undefined;

	const known = (field: string): boolean => Object.hasOwn(entries, field);
	const warnNoField = (field: string) =>
		warnings.push({ key: "expand_no_field", inputs: { field } });
	const warnUnknown = (field: string) =>
		warnings.push({ key: "expand_unknown_field", inputs: { field } });
	const put = (field: string, value: unknown) => {
		if (values.has(field)) {
			warnings.push({ key: "expand_repeated", inputs: { field } });
		}
		values.set(field, value);
	};
	const append = (field: string, items: string[]) => {
		const held = values.get(field);
		values.set(field, [...(Array.isArray(held) ? held : []), ...items]);
	};
	/** The value a converted field takes: a resolver's, the core date resolver's, or the text. */
	const convert = (field: string, raw: string, quoted: boolean): unknown => {
		const entry = entries[field] as SchemaLike;
		const kind = kindOf(entry);
		const resolver = abbreviation.resolvers?.[field];
		if (resolver !== undefined) {
			const value = resolver(raw, ctx);
			if (value === undefined) {
				fail("expand_invalid_value", { field, raw });
			}
			resolved.push({ field, raw, value: String(canonicalValue(value)) });
			return value;
		}
		if (kind === "date" || kind === "datetime") {
			const value = resolveDate(raw, ctx);
			if (value === undefined) {
				fail("expand_invalid_value", { field, raw });
			}
			resolved.push({ field, raw, value });
			return value;
		}
		if (kind === "list") {
			return quoted
				? [raw]
				: raw
						.split(",")
						.map((item) => item.trim())
						.filter((item) => item !== "");
		}
		return raw;
	};

	for (const token of tokens) {
		const tag = TAG.exec(token);
		const mention = MENTION.exec(token);
		const keyValue = KEY_VALUE.exec(token);
		const positional = abbreviation.positional?.find((rule) =>
			rule.pattern.test(token),
		);
		if (tag !== null) {
			if (known("tags")) {
				append("tags", [tag[1] as string]);
			} else {
				warnNoField("tags");
			}
		} else if (mention !== null) {
			const field = abbreviation.mention;
			if (field === undefined || !known(field)) {
				warnNoField(field ?? "mention");
			} else if (kindOf(entries[field] as SchemaLike) === "list") {
				append(field, [mention[1] as string]);
			} else {
				put(field, mention[1] as string);
			}
		} else if (keyValue !== null) {
			const field = keyValue[1] as string;
			const { text, quoted } = unquote(keyValue[2] as string);
			if (known(field)) {
				put(field, convert(field, text, quoted));
			} else {
				warnUnknown(field);
			}
		} else if (abbreviation.enums?.[token] !== undefined) {
			const field = abbreviation.enums[token] as string;
			if (known(field)) {
				put(field, token);
			} else {
				warnNoField(field);
			}
		} else if (positional !== undefined) {
			const field = positional.field;
			if (known(field)) {
				put(field, convert(field, token, false));
			} else {
				warnNoField(field);
			}
		} else if (abbreviation.timeField !== undefined && isTimeOfDay(token)) {
			if (pendingTime !== undefined) {
				warnings.push({
					key: "expand_repeated",
					inputs: { field: abbreviation.timeField },
				});
			}
			pendingTime = token;
		} else {
			free.push(token);
		}
	}
	if (waiting) {
		if (known("status")) {
			put("status", "waiting");
		} else {
			warnNoField("status");
		}
	}
	if (pendingTime !== undefined) {
		const field = abbreviation.timeField as string;
		const date = values.get(field);
		if (typeof date === "string" && DATE_ONLY.test(date)) {
			const value = `${date} ${pendingTime}`;
			values.set(field, value);
			resolved.push({ field, raw: pendingTime, value });
		} else {
			warnings.push({ key: "expand_time_without_date", inputs: { field } });
		}
	}

	const firstBody = [free.join(" "), colonBody ?? ""]
		.filter((part) => part !== "")
		.join(" ");
	const body = [firstBody, ...rest].join("\n").trim();
	if (body !== "" && contribution.body === "none") {
		fail("expand_body_not_allowed", { name });
	}

	const checked = v.safeParse(
		contribution.schema as v.GenericSchema,
		Object.fromEntries(values),
	);
	if (!checked.success) {
		const field = String(checked.issues[0]?.path?.[0]?.key ?? "");
		fail("expand_invalid_value", { field });
	}
	const data = checked.output as Record<string, unknown>;

	const form =
		typeof abbreviation.form === "function"
			? abbreviation.form(data)
			: (abbreviation.form ?? "fence");
	const node =
		form === "taskline"
			? taskLine(data, body, name)
			: block(data, body, contribution, name, pluginId, registry);
	const text = serialize(
		{ type: "root", children: [node] } as unknown as Root,
		registry,
	);
	return { node: node as SyntaxNode, text, resolved, warnings };
}

/** Whether a time of day (`H:mm`) is a real time: an hour below 24 and a minute below 60. */
function isTimeOfDay(token: string): boolean {
	const match = TIME_OF_DAY.exec(token);
	return match !== null && Number(match[1]) < 24 && Number(match[2]) < 60;
}

/**
 * A task line for a type that takes one: the checkbox is the status, the fields are the attribute
 * block (the status excepted), the body is the text.
 */
function taskLine(
	data: Record<string, unknown>,
	body: string,
	name: string,
): SyntaxNode {
	if (body.includes("\n")) {
		fail("expand_taskline_lines", { name });
	}
	const attributes: Record<string, string> = {};
	for (const [field, value] of Object.entries(data)) {
		const text = canonicalValue(value);
		if (field !== "status" && !(Array.isArray(text) && text.length === 0)) {
			attributes[field] = Array.isArray(text) ? text.join(",") : text;
		}
	}
	const status = typeof data.status === "string" ? data.status : "open";
	const item = {
		type: "listItem",
		spread: false,
		checked: null,
		status,
		attributes: { values: attributes, flags: [] },
		children: [
			{
				type: "paragraph",
				children: body === "" ? [] : [{ type: "text", value: body }],
			},
		],
	};
	return {
		type: "list",
		ordered: false,
		start: null,
		spread: false,
		children: [item],
	} as unknown as SyntaxNode;
}

/** A block of its type: the plugin's `toNode`, or the node the serializer writes from the data. */
function block(
	data: Record<string, unknown>,
	body: string,
	contribution: SyntaxContribution,
	name: string,
	pluginId: string,
	registry: SyntaxRegistry,
): SyntaxNode {
	const lang = contribution.lang ?? name;
	const parsed =
		contribution.body === "text"
			? body
			: (parse(body, registry.parseOptions) as unknown as SyntaxRoot);
	if (contribution.toNode !== undefined) {
		return contribution.toNode(data, parsed);
	}
	const fields = Object.fromEntries(
		Object.entries(data).map(([field, value]) => [
			field,
			canonicalValue(value),
		]),
	);
	const frontMatter =
		Object.keys(fields).length === 0
			? { source: "", data: {} }
			: { source: "", data: fields, document: new Document(fields) };
	return {
		type: "block",
		access: "public",
		lang,
		pluginId,
		frontMatter,
		bodyOffset: 0,
		...(typeof parsed === "string"
			? { body: parsed }
			: { children: parsed.children }),
	};
}
