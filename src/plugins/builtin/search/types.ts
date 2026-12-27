/*
 * The push API of `builtin:search`, as other plugins see it through `ctx.plugins.get("builtin:search")`,
 * and the types the plugin shares inside itself.
 */
import type { I18nKey, PlainText } from "@tingbok/plugin-sdk";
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

/**
 * The search plugin's public server API. Everything but `toPlainText` needs the system level, which hooks, events
 * and jobs have: what is written there is found by others.
 */
export interface SearchExports {
	/** Registers a kind (idempotent). The id must start with the calling plugin's id. */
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
}

/** The fallback of a stored kind label that no loaded module names. */
export type Label = string;
