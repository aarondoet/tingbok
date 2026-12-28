/*
 * What other plugins get from `builtin:search` through `ctx.plugins.get("builtin:search")`, and the types the plugin
 * shares inside itself.
 */
import type { AttachmentInfo, I18nKey, PlainText } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";

/** Access of an entry: what a public reader may see, or the full text for readers with internal access. */
export type EntryAccess = "public" | "internal";

/** A facet a kind declares: a filter on its results, when the kind is the only one selected. */
export interface SearchFacetDef {
	key: string;
	label: I18nKey;
	type: "enum" | "tags" | "handle" | "date" | "boolean";
	options?: { value: string; label: I18nKey }[];
}

/** A kind of results a plugin registers: the plugin's own id, a label, an icon and its facets. */
export interface SearchSourceKind {
	/** `<pluginId>/<kind>`, for example `builtin:todos/todo`. */
	id: string;
	label: I18nKey;
	icon: string;
	facets?: SearchFacetDef[];
}

export type FacetValue = string | string[] | boolean | Temporal.PlainDate;

/** An entry a plugin pushes. `sourceKey` is `<kind>:<entityId>` and stable for the entity. */
export interface SearchEntryInput {
	sourceKey: string;
	kind: string;
	access: EntryAccess;
	audience: { typeIds: string[] } | { authenticated: true };
	/** Whose `language` setting applies to the entry; absent means the instance default. */
	languageTypeId?: string;
	title: string;
	headings?: string;
	body: string;
	/** An app-relative path of the result page. */
	url: string;
	/** The permission a reader needs for the result to be a link. */
	linkPermission?: string;
	date?: Temporal.PlainDate;
	facets?: Record<string, FacetValue>;
	badges?: { label: I18nKey; icon: string }[];
}

/** What `query` looks for: some text, some filter, or both. */
export interface SearchQuery {
	/** The words, with the operators of the search field: `"a phrase"`, `or` and `-without`. */
	text?: string;
	/** Only these kinds, such as `builtin:todos/todo`. */
	kinds?: string[];
	/** Only what belongs to one of these meeting types. */
	typeIds?: string[];
	from?: Temporal.PlainDate;
	to?: Temporal.PlainDate;
	/**
	 * Values of the facets of the kind, which takes exactly one in `kinds`: an entry has one of the values, `true`
	 * or `false` for a yes-or-no facet. A date facet takes its first and its last day, either may be empty.
	 */
	facets?: Record<string, string[]>;
	/** The page, from 1 to 50, with 20 results each. */
	page?: number;
	/** The address of an anonymous visitor (`clientAddress` of your handler), whose searches are counted by it. */
	clientAddress?: string;
}

/** One result, in the version its reader may see. */
export interface SearchResult {
	id: number;
	/** `<kind>:<entityId>`, as the plugin of the kind pushed it. */
	sourceKey: string;
	kind: string;
	/** The message key of the kind's label, and its icon. */
	kindLabel: string;
	kindIcon: string;
	access: EntryAccess;
	title: string;
	/** Absent when the reader may not open the page. */
	url?: string;
	/** `YYYY-MM-DD`. */
	date?: string;
	/** The entry's facets as stored: text, a list of text, or `true` and `false`. */
	facets: Record<string, unknown>;
	badges: { label: string; icon: string }[];
	/** A part of the text, with the words that matched. */
	snippet: { text: string; match: boolean }[];
}

/** One page of results. */
export interface SearchResults {
	results: SearchResult[];
	/** How many there are on all pages. */
	total: number;
	page: number;
	pages: number;
	/** The results of each kind, whatever `kinds` asks for. */
	counts: Record<string, number>;
}

/** Reads the text of attachments of some media types, so that they are found by it. */
export interface TextExtractor {
	/** Lower-case words, unique in your plugin. */
	id: string;
	/** Such as `application/pdf`, or `image/*` for a whole kind. One that names the type goes before those. */
	mimeTypes: string[];
	/**
	 * The plain text of the file. It runs in a job, at system level, once for each file and version of your plugin.
	 * Stop when `signal` ends: the text comes too late then. A file that fails is found by its name only.
	 */
	extract(
		file: AttachmentInfo & {
			protocolId: string;
			body: ReadableStream<Uint8Array>;
			signal: AbortSignal;
		},
	): Promise<string>;
}

/** The search plugin's public server API. */
export interface SearchExports {
	/**
	 * Searches for whoever the code acts for: with a user's or a visitor's rights and within their searches per
	 * minute, or everything and without a limit at system level. Refusals, such as an empty query, are `ActionAbort`s
	 * with a message.
	 */
	query(query: SearchQuery): Promise<SearchResults>;
	/** Adds a way to read the text of attachments. Call it with `ctx.plugins.extend` in your `setup`. */
	registerExtractor(extractor: TextExtractor): void;
	/** Registers a kind (idempotent, at system level like everything that writes). The id must start with the calling plugin's id. */
	registerSourceKind(kind: SearchSourceKind): Promise<void>;
	/** Writes an entry (idempotent; an unchanged entry is not written again). */
	upsertEntry(
		input: SearchEntryInput,
		options?: { syncRun?: string },
	): Promise<void>;
	/** Removes the entry of a source, at one access level or both. */
	removeEntry(sourceKey: string, access?: EntryAccess): Promise<void>;
	/** Starts a full sync of a kind and returns its run id. */
	beginSync(kind: string): Promise<string>;
	/** Ends a full sync: the kind's entries that the run did not upsert are removed. */
	endSync(kind: string, syncRun: string): Promise<void>;
	/** The plain text of a Markdown text, as entries store it. */
	toPlainText(markdown: string): PlainText;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:search": SearchExports;
	}
	interface PluginComponents {
		/** A result on the search page. Replace it for your own kind and show the original for all others. */
		"builtin:search/ResultRow": { result: SearchResult };
		/**
		 * The field of the search form for a facet of the type `handle`: people and groups by their handles. `name`
		 * is the form's parameter; it may be sent several times, or once with commas. `value` holds the handles
		 * with commas between them.
		 */
		"builtin:search/HandleField": { name: string; value: string };
	}
}

/** The fallback of a stored kind label that no loaded module names. */
export type Label = string;
