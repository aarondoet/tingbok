/*
 * Front matter: the core keys, the declared fields of a meeting type and the keys plugins claim,
 * compiled into one Valibot schema per meeting type.
 *
 * A protocol's meeting type is a property of its record, not of its text, so the schema is compiled
 * for the type the caller passes. Keys that nobody claims are preserved in the parsed value and
 * reported by `unclaimedKeys`, which lint turns into the `core/unknown-key` warning. Dates parse to
 * Temporal values: the zone is never in the text.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals. The bus cache that holds the compiled schemas
 * lives on the server (`#lib/server/front-matter/schemas.ts`).
 */
import type { GenericSchema } from "valibot";
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";

/** The front-matter keys core owns: the date that orders the protocol, its end and its title. */
export const CORE_KEYS: readonly string[] = ["date", "end", "title"];

/**
 * The key a text may still carry from before the meeting type left the Markdown. It is not a core
 * key: a text that has it gets the unknown-key warning, and a declared field cannot take the name.
 */
export const RETIRED_TYPE_KEY = "type";

/** The kinds a declared field can have. */
export const FIELD_KINDS = [
	"text",
	"longtext",
	"number",
	"bool",
	"date",
	"datetime",
	"person",
	"persons",
	"enum",
] as const;

export type FieldKind = (typeof FIELD_KINDS)[number];

/** Text in each locale the form shows, keyed by locale tag. */
export type LocalizedString = Readonly<Record<string, string>>;

/** One choice of an `enum` field. */
export interface FieldOption {
	readonly value: string;
	readonly label: LocalizedString;
}

/** A metadata field a meeting type declares. */
export interface FieldDef {
	/** The front-matter key, unique within the type. */
	readonly key: string;
	readonly label: LocalizedString;
	readonly kind: FieldKind;
	readonly required: boolean;
	/** The choices of an `enum` field; required for one. */
	readonly options?: readonly FieldOption[];
	/** Pre-fills the form. Reading a text never fills a missing key from it. */
	readonly default?: unknown;
}

/** A meeting type as the front matter needs it: its short name and declared fields. */
export interface MeetingTypeDefinition {
	readonly short: string;
	readonly fields: readonly FieldDef[];
}

/** The front-matter keys an enabled plugin owns, each with its Valibot schema. */
export interface PluginClaim {
	readonly pluginId: string;
	readonly keys: Readonly<Record<string, GenericSchema>>;
}

/** Thrown when a meeting type's schema cannot be compiled. It names every clash in one error. */
export class FrontMatterSchemaError extends Error {
	readonly problems: readonly string[];

	constructor(short: string, problems: readonly string[]) {
		super(
			`The front matter of meeting type "${short}" cannot be compiled:\n${problems.map((p) => `- ${p}`).join("\n")}`,
		);
		this.name = "FrontMatterSchemaError";
		this.problems = problems;
	}
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
/** A person's handle as text: `@` and a name, the same form as a mention in the document. */
const HANDLE = /^@[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?$/u;

/**
 * A string that matches `pattern` and parses with `parse`, piped into the parsed value. Anything
 * that does not parse (`2026-02-30`) is refused with the `expected` message.
 */
function parsed<T>(
	pattern: RegExp,
	parse: (text: string) => T,
	expected: string,
): GenericSchema {
	const parses = (text: string): boolean => {
		try {
			parse(text);
			return true;
		} catch {
			return false;
		}
	};
	return v.pipe(
		v.string(expected),
		v.regex(pattern, expected),
		v.check(parses, expected),
		v.transform(parse),
	);
}

const plainDate = (text: string) => Temporal.PlainDate.from(text);
const plainDateTime = (text: string) =>
	Temporal.PlainDateTime.from(text.replace(" ", "T"));
const plainTime = (text: string) => Temporal.PlainTime.from(text);

/** The core `date`: a day, or a day with its time (`YYYY-MM-DD HH:mm`). */
const coreDate = v.union([
	parsed(DATE, plainDate, "a date (YYYY-MM-DD)"),
	parsed(DATE_TIME, plainDateTime, "a date and time (YYYY-MM-DD HH:mm)"),
]);

/** The core `end`: a day, a day with its time, or a time on the start date. */
const coreEnd = v.union([
	parsed(DATE, plainDate, "a date (YYYY-MM-DD)"),
	parsed(DATE_TIME, plainDateTime, "a date and time (YYYY-MM-DD HH:mm)"),
	parsed(TIME, plainTime, "a time (HH:mm)"),
]);

/** A value of one declared kind, required or not. */
function valueOf(field: FieldDef): GenericSchema {
	// A required text holds something other than blanks; `  ` is as empty as `""`.
	const text = field.required
		? v.pipe(
				v.string(),
				v.check((value) => value.trim() !== "", "a non-blank text"),
			)
		: v.string();
	switch (field.kind) {
		case "text":
		case "longtext":
			return text;
		case "number":
			return v.pipe(v.number(), v.finite());
		case "bool":
			return v.boolean();
		case "date":
			return parsed(DATE, plainDate, "a date (YYYY-MM-DD)");
		case "datetime":
			return parsed(
				DATE_TIME,
				plainDateTime,
				"a date and time (YYYY-MM-DD HH:mm)",
			);
		case "person":
			return v.pipe(v.string(), v.regex(HANDLE, "a handle (@name)"));
		case "persons": {
			const handles = v.array(
				v.pipe(v.string(), v.regex(HANDLE, "a handle (@name)")),
			);
			return field.required ? v.pipe(handles, v.nonEmpty()) : handles;
		}
		case "enum":
			// `effectiveSchema` refuses an enum without options before it compiles any field.
			return v.picklist(
				(field.options as readonly FieldOption[]).map((option) => option.value),
			);
	}
}

/** The schema of one declared field: required fields must be present, optional ones may be absent. */
function fieldSchema(field: FieldDef): GenericSchema {
	const schema = valueOf(field);
	return field.required ? schema : v.optional(schema);
}

/** The problems with an enum field that has no choices. */
function enumProblems(fields: readonly FieldDef[]): string[] {
	return fields
		.filter(
			(field) =>
				field.kind === "enum" &&
				(field.options === undefined || field.options.length === 0),
		)
		.map((field) => `the field "${field.key}" is an enum without options`);
}

/** The problems with the declared keys and the plugin claims: every clash is reported. */
function clashProblems(
	type: MeetingTypeDefinition,
	claims: readonly PluginClaim[],
): string[] {
	const problems: string[] = [];
	const declared = new Set<string>();
	for (const field of type.fields) {
		if (CORE_KEYS.includes(field.key) || field.key === RETIRED_TYPE_KEY) {
			problems.push(`the field "${field.key}" is a reserved key`);
		} else if (declared.has(field.key)) {
			problems.push(`the field "${field.key}" is declared twice`);
		}
		declared.add(field.key);
	}
	const owner = new Map<string, string>();
	for (const claim of claims) {
		for (const key of Object.keys(claim.keys)) {
			if (CORE_KEYS.includes(key)) {
				problems.push(`plugin ${claim.pluginId} claims the core key "${key}"`);
			} else if (declared.has(key)) {
				problems.push(
					`plugin ${claim.pluginId} claims "${key}", which the type declares`,
				);
			} else if (owner.has(key)) {
				problems.push(
					`"${key}" is claimed by plugin ${owner.get(key)} and plugin ${claim.pluginId}`,
				);
			} else {
				owner.set(key, claim.pluginId);
			}
		}
	}
	return problems;
}

/**
 * The effective schema of a meeting type: the core keys, its declared fields and the keys of the
 * enabled plugins, as one object schema that keeps the keys nobody claims. Throws a
 * `FrontMatterSchemaError` that names every clash when the type cannot be compiled.
 */
export function effectiveSchema(
	type: MeetingTypeDefinition,
	claims: readonly PluginClaim[] = [],
): GenericSchema {
	const problems = [
		...enumProblems(type.fields),
		...clashProblems(type, claims),
	];
	if (problems.length > 0) {
		throw new FrontMatterSchemaError(type.short, problems);
	}
	const entries: Record<string, GenericSchema> = {
		date: coreDate,
		end: v.optional(coreEnd),
		title: v.optional(v.string()),
	};
	for (const field of type.fields) {
		entries[field.key] = fieldSchema(field);
	}
	for (const claim of claims) {
		Object.assign(entries, claim.keys);
	}
	return v.looseObject(entries);
}

/**
 * The claims of the running plugins as a meeting type takes them: a key that the type declares as a field
 * stays the type's (its declared field is checked, the plugin's claim on that key is left out), so a type
 * seeded with a `location` field and a plugin that claims `location` do not clash. Two plugins that claim
 * one key, or a claim on a core key, still do (`effectiveSchema` refuses them).
 */
export function claimsBeyondDeclared(
	claims: readonly PluginClaim[],
	type: MeetingTypeDefinition,
): PluginClaim[] {
	const declared = new Set(type.fields.map((field) => field.key));
	return claims.flatMap((claim) => {
		const keys = Object.fromEntries(
			Object.entries(claim.keys).filter(([key]) => !declared.has(key)),
		);
		return Object.keys(keys).length === 0
			? []
			: [{ pluginId: claim.pluginId, keys }];
	});
}

/**
 * The keys of a front matter that nobody claims: not a core key, not a declared field of the type,
 * not claimed by an enabled plugin. They are preserved; lint reports them as a warning.
 */
export function unclaimedKeys(
	data: unknown,
	type: MeetingTypeDefinition,
	claims: readonly PluginClaim[] = [],
): string[] {
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		return [];
	}
	const known = new Set<string>(CORE_KEYS);
	for (const field of type.fields) known.add(field.key);
	for (const claim of claims) {
		for (const key of Object.keys(claim.keys)) known.add(key);
	}
	return Object.keys(data).filter((key) => !known.has(key));
}
