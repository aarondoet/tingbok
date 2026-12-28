/*
 * The actions and routes of `builtin:search`, with their schemas. The query takes the same flat parameters
 * whether a page calls the action or the API reads the query string: `q`, comma-separated `kind` and `type`
 * lists, `from` and `to` dates, `page`, and `facet.<key>` with comma-separated values. A date facet takes its first
 * and last day that way, or as `facet.<key>.from` and `facet.<key>.to`, the two fields of a form.
 */
import * as v from "valibot";
import { languageSchema } from "./language.ts";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The flat query parameters; facet keys (`facet.<key>`) are kept as they come. */
export const queryParams = v.looseObject({
	q: v.optional(v.pipe(v.string(), v.maxLength(200)), ""),
	kind: v.optional(v.pipe(v.string(), v.maxLength(2000)), ""),
	type: v.optional(v.pipe(v.string(), v.maxLength(2000)), ""),
	from: v.optional(
		v.union([v.literal(""), v.pipe(v.string(), v.regex(ISO_DAY))]),
		"",
	),
	to: v.optional(
		v.union([v.literal(""), v.pipe(v.string(), v.regex(ISO_DAY))]),
		"",
	),
	page: v.optional(v.pipe(v.string(), v.regex(/^\d{1,3}$/)), "1"),
});

export type QueryParams = v.InferOutput<typeof queryParams>;

const part = v.object({ text: v.string(), match: v.boolean() });
const badge = v.object({ label: v.string(), icon: v.string() });

/** A result as a reader sees it. `url` is absent when the reader may not follow the link. */
const resultRow = v.object({
	id: v.number(),
	sourceKey: v.string(),
	kind: v.string(),
	kindLabel: v.string(),
	kindIcon: v.string(),
	access: v.picklist(["public", "internal"]),
	title: v.string(),
	url: v.optional(v.string()),
	date: v.optional(v.string()),
	facets: v.record(v.string(), v.unknown()),
	badges: v.array(badge),
	snippet: v.array(part),
});

/** A kind as the filters offer it. */
const kindView = v.object({
	id: v.string(),
	label: v.string(),
	icon: v.string(),
	facets: v.array(
		v.object({
			key: v.string(),
			label: v.string(),
			type: v.picklist(["enum", "tags", "handle", "date", "boolean"]),
			options: v.array(v.object({ value: v.string(), label: v.string() })),
		}),
	),
});

/** What the filters offer: the kinds, and the meeting types whose entries the reader may find. */
export const filtersView = v.object({
	kinds: v.array(kindView),
	types: v.array(v.object({ id: v.string(), name: v.string() })),
});

export type FiltersDto = v.InferOutput<typeof filtersView>;
export type FacetDto = FiltersDto["kinds"][number]["facets"][number];

/** One page of results. */
export const resultsView = v.object({
	rows: v.array(resultRow),
	total: v.number(),
	page: v.number(),
	pages: v.number(),
	counts: v.record(v.string(), v.number()),
	...filtersView.entries,
});

export type ResultsDto = v.InferOutput<typeof resultsView>;
export type ResultRowDto = v.InferOutput<typeof resultRow>;

export const declared = {
	query: {
		input: queryParams,
		output: resultsView,
	},
	/** The filters alone, for the page before there is something to look for. */
	filters: {
		input: v.object({}),
		output: filtersView,
	},
	overview: {
		input: v.object({}),
		output: v.object({
			kinds: v.array(
				v.object({ id: v.string(), label: v.string(), entries: v.number() }),
			),
			rebuiltAt: v.optional(v.string()),
			/** The attachments whose text was read, and those that failed; absent while no plugin reads any. */
			attachments: v.optional(
				v.object({ read: v.number(), failed: v.number() }),
			),
		}),
	},
	rebuild: {
		input: v.object({}),
		output: v.object({ started: v.boolean() }),
	},
	/** The plugin's section of the meeting type form: the type's own language, absent for the instance's default. */
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			language: v.optional(languageSchema),
			defaultLanguage: languageSchema,
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			language: v.optional(languageSchema),
		}),
		output: v.object({ saved: v.boolean() }),
	},
	/** Whether the public search page and its header field are offered: anonymous search is on and a type allows it. */
	availability: {
		input: v.object({}),
		output: v.object({ anonymous: v.boolean() }),
	},
} as const;
