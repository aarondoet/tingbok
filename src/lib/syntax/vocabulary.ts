/*
 * The vocabulary that the core quick fixes choose their candidates from (`QuickFixVocabulary`): the
 * keys the front matter accepts, the date fields, the statuses, the flags, the block names and kinds,
 * and which node kinds may not stand inside which. Built once per registry and protocol type, as
 * plain data, so the browser and the server hold the same values.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type {
	DateFieldKind,
	LintData,
	NodeKind,
	QuickFixVocabulary,
} from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import {
	CORE_KEYS,
	type MeetingTypeDefinition,
	type PluginClaim,
} from "./frontmatter.ts";
import { CORE_INTERNAL_KIND, isForbidden, kindOf } from "./nesting.ts";
import type { SyntaxRegistry } from "./registry.ts";
import { KNOWN_FLAGS } from "./lint.ts";
import { INTERNAL_LANG } from "./internal.ts";
import { motionDataOf } from "./motion-rules.ts";

/** The key that every block's front matter claims for suppressions. */
export const SUPPRESSION_KEY = "lint-ignore";

/** A schema read as the object it is, through the wrappers a contribution may put around it. */
interface SchemaLike {
	readonly type: string;
	readonly entries?: Readonly<Record<string, SchemaLike>>;
	readonly wrapped?: SchemaLike;
	readonly options?: readonly SchemaLike[];
	readonly pipe?: readonly SchemaLike[];
	readonly class?: unknown;
}

/** The schema under the wrappers a contribution may put around it (optional, nullable, piped). */
function unwrap(schema: SchemaLike): SchemaLike {
	if (schema.wrapped !== undefined) {
		return unwrap(schema.wrapped);
	}
	if (schema.pipe !== undefined) {
		return unwrap(schema.pipe[0] as SchemaLike);
	}
	return schema;
}

/** The entries of an object schema, looking through the wrappers; none for a schema that is not an object. */
function entriesOf(schema: SchemaLike): Readonly<Record<string, SchemaLike>> {
	return unwrap(schema).entries ?? {};
}

/** The date kind of a field's schema: a calendar date, a date with its time, or either, or none. */
export function dateKindOf(schema: SchemaLike): DateFieldKind | undefined {
	const inner = unwrap(schema);
	if (inner.type !== "union") {
		return undefined;
	}
	const classes = (inner.options as readonly SchemaLike[])
		.filter((option) => option.type === "instance")
		.map((option) => option.class);
	const date = classes.includes(Temporal.PlainDate);
	const dateTime = classes.includes(Temporal.PlainDateTime);
	if (date && dateTime) {
		return "either";
	}
	if (date) {
		return "date";
	}
	return dateTime ? "datetime" : undefined;
}

/** The date fields of one schema, by key. */
function dateFieldsOf(schema: SchemaLike): Record<string, DateFieldKind> {
	const fields: Record<string, DateFieldKind> = {};
	for (const [key, entry] of Object.entries(entriesOf(schema))) {
		const kind = dateKindOf(entry);
		if (kind !== undefined) {
			fields[key] = kind;
		}
	}
	return fields;
}

/** What the vocabulary is built from: the registry, and the protocol's type with its plugin claims. */
export interface VocabularyInput {
	readonly registry: Pick<
		SyntaxRegistry,
		"blockFor" | "registrations" | "statuses" | "taskLineOwner" | "nesting"
	>;
	/** The protocol's meeting type. Without it, the protocol keys are the core ones. */
	readonly meetingType?: MeetingTypeDefinition;
	/** The front-matter keys of the enabled plugins. */
	readonly claims?: readonly PluginClaim[];
	/** The lint data of the plugins: the one that owns the `motion` block defines the categories and proposers. */
	readonly data?: LintData;
}

/** Builds the vocabulary of a registry and a protocol type. */
export function vocabularyOf(input: VocabularyInput): QuickFixVocabulary {
	const { registry, meetingType, claims = [] } = input;
	const motions = motionDataOf(registry, input.data);
	const protocolKeys = new Set<string>(CORE_KEYS);
	const protocolDates: Record<string, DateFieldKind> = {
		date: "either",
		end: "either",
	};
	for (const field of meetingType?.fields ?? []) {
		protocolKeys.add(field.key);
		if (field.kind === "date") {
			protocolDates[field.key] = "date";
		} else if (field.kind === "datetime") {
			protocolDates[field.key] = "datetime";
		}
	}
	for (const claim of claims) {
		for (const key of Object.keys(claim.keys)) {
			protocolKeys.add(key);
		}
	}
	const blockKeys: Record<string, string[]> = {};
	const blockDates: Record<string, Record<string, DateFieldKind>> = {};
	const blockNames: string[] = [];
	// The internal fence is core's block type, which the registrations do not list.
	const kindOfLang: Record<string, string> = {
		[INTERNAL_LANG]: CORE_INTERNAL_KIND,
	};
	for (const registration of registry.registrations) {
		const { lang, aliases = [], schema } = registration.contribution;
		if (lang === undefined) {
			continue;
		}
		blockKeys[lang] = [
			...Object.keys(entriesOf(schema as unknown as SchemaLike)),
			SUPPRESSION_KEY,
		];
		blockDates[lang] = dateFieldsOf(schema as unknown as SchemaLike);
		blockNames.push(lang, ...aliases);
		kindOfLang[lang] = kindOf(registration) as string;
	}
	const taskLineKind =
		registry.taskLineOwner === undefined
			? undefined
			: kindOf(registry.taskLineOwner);
	const kinds = new Set<NodeKind>([
		CORE_INTERNAL_KIND,
		...Object.values(kindOfLang),
		...(taskLineKind === undefined ? [] : [taskLineKind]),
	]);
	const forbiddenAncestors: Record<string, readonly NodeKind[]> = {};
	for (const inner of kinds) {
		forbiddenAncestors[inner] = [...kinds].filter((outer) =>
			isForbidden(registry.nesting, inner, outer),
		);
	}
	return {
		keys: {
			protocol: [...protocolKeys],
			blocks: blockKeys,
		},
		dateFields: {
			protocol: protocolDates,
			blocks: blockDates,
		},
		statuses: registry.statuses.map((entry) => ({
			char: entry.char,
			status: entry.status,
		})),
		flags: [...KNOWN_FLAGS],
		blockNames,
		kindOfLang,
		...(taskLineKind === undefined ? {} : { taskLineKind }),
		forbiddenAncestors,
		categories: (motions?.categories ?? []).map(({ key }) => key),
		proposers: (motions?.people ?? [])
			.filter((person) => person.archived !== true)
			.map((person) => person.handle ?? person.name),
	};
}
