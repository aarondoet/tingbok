/*
 * The index's writes: kinds, entries and full syncs. Every provider and the search plugin's own indexer go
 * through here, so the rules are one set: a kind belongs to the plugin that registered it, an entry's facets
 * match the kind's declared facets, a written entry is never rewritten when its content is unchanged, and a
 * full sync removes what it did not upsert.
 *
 * Writes run in the caller's transaction. Pure apart from the database and the hash (Web Crypto).
 */
import type { I18nKey, Logger, PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, ne, or } from "drizzle-orm";
import * as v from "valibot";
import type { SearchLanguage } from "./language.ts";
import { searchEntry, searchSourceKind } from "./schema.ts";
import type {
	EntryAccess,
	SearchEntryInput,
	SearchFacetDef,
	SearchSourceKind,
} from "./types.ts";

/** The longest text an entry stores per field, in characters (the longer text is cut at a word). */
export const TEXT_LIMIT = 500_000;
/** The longest facets of an entry, as JSON text. */
export const FACETS_LIMIT = 4096;

/** A kind's facet as the database holds it: its labels are message keys. */
export interface StoredFacet {
	key: string;
	label: string;
	type: SearchFacetDef["type"];
	options?: { value: string; label: string }[];
}

/** A write the index refuses: the caller's input is not valid for the index. */
export class SearchInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SearchInputError";
	}
}

/** An entry as the table holds it, before the sync run and the language are known. */
export interface EntryRow {
	sourceKey: string;
	access: EntryAccess;
	kind: string;
	pluginId: string;
	protocolId: string | null;
	audienceTypeIds: string[];
	audienceAuthenticated: boolean;
	languageTypeId: string | null;
	language: SearchLanguage;
	title: string;
	headings: string;
	body: string;
	url: string;
	linkPermission: string | null;
	date: string | null;
	facets: Record<string, unknown>;
	badges: { label: string; icon: string }[];
	anonymous: boolean;
}

/** Whether a value is a message reference (`m.key`). */
export const isI18nKey = (value: unknown): value is I18nKey =>
	typeof value === "function" &&
	typeof (value as { key?: unknown }).key === "string";

const label = v.custom<I18nKey>(isI18nKey, "a message reference");

const facetType = v.picklist(["enum", "tags", "handle", "date", "boolean"]);
const facetDef = v.object({
	key: v.pipe(v.string(), v.regex(/^[a-z][a-z0-9_-]{0,39}$/)),
	label,
	type: facetType,
	options: v.optional(
		v.array(v.object({ value: v.pipe(v.string(), v.maxLength(100)), label })),
	),
});

/** A kind as a plugin registers it. */
export const kindSchema = v.object({
	id: v.pipe(
		v.string(),
		v.regex(/^[a-z0-9:-]+\/[a-z0-9-]+$/),
		v.maxLength(200),
	),
	label,
	icon: v.pipe(v.string(), v.minLength(1), v.maxLength(60)),
	facets: v.optional(v.array(facetDef), []),
});

const appPath = /^\/(?!\/)[^\\\s]*$/;

/** An entry as a plugin pushes it. */
export const entrySchema = v.object({
	sourceKey: v.pipe(v.string(), v.minLength(1), v.maxLength(300)),
	kind: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
	access: v.picklist(["public", "internal"]),
	audience: v.union([
		v.object({ typeIds: v.array(v.pipe(v.string(), v.minLength(1))) }),
		v.object({ authenticated: v.literal(true) }),
	]),
	languageTypeId: v.optional(v.string()),
	title: v.pipe(v.string(), v.maxLength(300)),
	headings: v.optional(v.string()),
	body: v.string(),
	url: v.pipe(v.string(), v.regex(appPath)),
	linkPermission: v.optional(v.string()),
	date: v.optional(
		v.custom<Temporal.PlainDate>(
			(value) => value instanceof Temporal.PlainDate,
			"a plain date",
		),
	),
	facets: v.optional(v.record(v.string(), v.unknown())),
	badges: v.optional(v.array(v.object({ label, icon: v.string() }))),
});

/** Parses a value with a schema, or throws the index's own error with the first problem. */
export function parseInput<S extends v.GenericSchema>(
	schema: S,
	value: unknown,
	what: string,
): v.InferOutput<S> {
	const result = v.safeParse(schema, value);
	if (!result.success) {
		const issue = result.issues[0] as v.BaseIssue<unknown>;
		const at = issue.path?.map((part) => String(part.key)).join(".") ?? "";
		throw new SearchInputError(
			`${what}${at === "" ? "" : ` (${at})`} is not valid: ${issue.message}`,
		);
	}
	return result.output;
}

/** The facets of a kind, checked and stored as JSON: values match the declared key and type. */
export function checkFacets(
	declared: readonly StoredFacet[],
	facets: Record<string, unknown> | undefined,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(facets ?? {})) {
		const def = declared.find((candidate) => candidate.key === key);
		if (def === undefined) {
			throw new SearchInputError(`facet ${key} is not declared by its kind`);
		}
		out[key] = facetValue(def, value);
	}
	const size = JSON.stringify(out).length;
	if (size > FACETS_LIMIT) {
		throw new SearchInputError(
			`facets are longer than ${FACETS_LIMIT} characters`,
		);
	}
	return out;
}

const isTextList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

function facetValue(def: StoredFacet, value: unknown): unknown {
	switch (def.type) {
		case "enum":
			if (
				typeof value !== "string" ||
				!def.options?.some((o) => o.value === value)
			) {
				throw new SearchInputError(
					`facet ${def.key} must be one of its options`,
				);
			}
			return value;
		case "tags":
		case "handle":
			if (typeof value === "string" && def.type === "handle") return [value];
			if (!isTextList(value)) {
				throw new SearchInputError(`facet ${def.key} must be a list of text`);
			}
			return value;
		case "date":
			if (!(value instanceof Temporal.PlainDate)) {
				throw new SearchInputError(`facet ${def.key} must be a plain date`);
			}
			return value.toString();
		case "boolean":
			if (typeof value !== "boolean") {
				throw new SearchInputError(`facet ${def.key} must be true or false`);
			}
			return value;
	}
}

/** Cuts a text to the limit at a word boundary; the cut is reported to the log. */
export function limited(text: string, logger: Logger, field: string): string {
	if (text.length <= TEXT_LIMIT) return text;
	const cut = text.slice(0, TEXT_LIMIT);
	const space = cut.lastIndexOf(" ");
	logger.warn({ field, length: text.length }, "search text truncated");
	return space > 0 ? cut.slice(0, space) : cut;
}

/** The hash of an entry's stored content: an unchanged content is not written again. */
export async function payloadHash(row: EntryRow): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify(row));
	const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

/** The stored row for an entry, from the content and the resolved language. */
export function rowOf(
	input: Omit<
		SearchEntryInput,
		"facets" | "badges" | "audience" | "date" | "title" | "headings" | "body"
	> & {
		title: string;
		headings?: string;
		body: string;
		audience: SearchEntryInput["audience"];
		date?: Temporal.PlainDate;
	},
	extra: {
		pluginId: string;
		protocolId: string | null;
		language: SearchLanguage;
		facets: Record<string, unknown>;
		badges: { label: string; icon: string }[];
		anonymous: boolean;
	},
	logger: Logger,
): EntryRow {
	const audience = input.audience;
	return {
		sourceKey: input.sourceKey,
		access: input.access,
		kind: input.kind,
		pluginId: extra.pluginId,
		protocolId: extra.protocolId,
		audienceTypeIds: "typeIds" in audience ? [...audience.typeIds] : [],
		audienceAuthenticated: "authenticated" in audience,
		languageTypeId: input.languageTypeId ?? null,
		language: extra.language,
		title: limited(input.title, logger, "title"),
		headings: limited(input.headings ?? "", logger, "headings"),
		body: limited(input.body, logger, "body"),
		url: input.url,
		linkPermission: input.linkPermission ?? null,
		date: input.date?.toString() ?? null,
		facets: extra.facets,
		badges: extra.badges,
		anonymous: extra.anonymous,
	};
}

/** The kind when the plugin registered it; a kind of another plugin, or an unknown one, is refused. */
export async function ownedKind(
	tx: PluginDb,
	pluginId: string,
	kindId: string,
): Promise<{ id: string; facets: StoredFacet[] }> {
	const [found] = await tx
		.select({
			id: searchSourceKind.id,
			pluginId: searchSourceKind.pluginId,
			facets: searchSourceKind.facets,
		})
		.from(searchSourceKind)
		.where(eq(searchSourceKind.id, kindId))
		.limit(1);
	if (found === undefined || found.pluginId !== pluginId) {
		throw new SearchInputError(
			`kind ${kindId} is not registered by ${pluginId}`,
		);
	}
	return { id: found.id, facets: found.facets as StoredFacet[] };
}

/** Registers (or updates) a kind of the calling plugin. */
export async function registerKind(
	tx: PluginDb,
	pluginId: string,
	kind: SearchSourceKind,
	now: string,
): Promise<void> {
	const parsed = parseInput(kindSchema, kind, "kind");
	if (!parsed.id.startsWith(`${pluginId}/`)) {
		throw new SearchInputError(
			`kind ${parsed.id} must start with ${pluginId}/`,
		);
	}
	const facets = parsed.facets ?? [];
	const keys = facets.map((facet) => facet.key);
	if (new Set(keys).size !== keys.length) {
		throw new SearchInputError(`kind ${parsed.id} declares a facet twice`);
	}
	const values = {
		id: parsed.id,
		pluginId,
		label: parsed.label.key,
		icon: parsed.icon,
		facets: facets.map((facet) => ({
			key: facet.key,
			label: facet.label.key,
			type: facet.type,
			...(facet.options === undefined
				? {}
				: {
						options: facet.options.map((option) => ({
							value: option.value,
							label: option.label.key,
						})),
					}),
		})),
		updatedAt: now,
	};
	await tx
		.insert(searchSourceKind)
		.values(values)
		.onConflictDoUpdate({
			target: searchSourceKind.id,
			set: {
				label: values.label,
				icon: values.icon,
				facets: values.facets,
				updatedAt: now,
			},
		});
}

/**
 * Writes an entry: one row per source and access level, replaced when its content changed and left alone
 * when it did not. The sync run is recorded either way, so a full sync keeps the entries it upserted.
 */
export async function writeEntry(
	tx: PluginDb,
	row: EntryRow,
	syncRun: string,
): Promise<void> {
	const hash = await payloadHash(row);
	const content = Object.fromEntries(
		Object.entries(row).filter(
			([key]) => key !== "sourceKey" && key !== "access",
		),
	);
	await tx
		.insert(searchEntry)
		.values({ ...row, payloadHash: hash, syncRun })
		.onConflictDoUpdate({
			target: [searchEntry.sourceKey, searchEntry.access],
			set: { ...content, payloadHash: hash, syncRun },
			setWhere: or(
				ne(searchEntry.payloadHash, hash),
				ne(searchEntry.syncRun, syncRun),
			),
		});
}

/** Removes the entries of a source, one access level or both. */
export async function deleteEntries(
	tx: PluginDb,
	sourceKey: string,
	access?: EntryAccess,
): Promise<void> {
	await tx
		.delete(searchEntry)
		.where(
			access === undefined
				? eq(searchEntry.sourceKey, sourceKey)
				: and(
						eq(searchEntry.sourceKey, sourceKey),
						eq(searchEntry.access, access),
					),
		);
}

/** Removes the entries of a kind that a full sync did not write: the ones of earlier runs. */
export async function endKindSync(
	tx: PluginDb,
	kind: string,
	syncRun: string,
): Promise<void> {
	await tx
		.delete(searchEntry)
		.where(
			and(
				eq(searchEntry.kind, kind),
				ne(searchEntry.syncRun, syncRun),
				ne(searchEntry.syncRun, ""),
			),
		);
}

/** The source key must name the kind it is pushed for: `<kind>:<entityId>`. */
export function checkSourceKey(kind: string, sourceKey: string): void {
	if (
		!sourceKey.startsWith(`${kind}:`) ||
		sourceKey.length <= kind.length + 1
	) {
		throw new SearchInputError(
			`source key ${sourceKey} must start with ${kind}:`,
		);
	}
}
