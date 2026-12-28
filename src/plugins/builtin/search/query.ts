/*
 * The query: visibility first, then one entry per source, then the text, the filters and the ranking.
 *
 * A reader gets at most one entry of each source, the internal one when the reader may read it and it
 * exists, so a result, its snippet and every count come from text the reader may read. Entries of plugins
 * that are not enabled are never returned. Text is matched with `websearch_to_tsquery` in each
 * configuration in use, so the GIN index serves every branch. Snippets are plain text: the match markers
 * are control characters that the caller turns into highlighted parts, never HTML.
 *
 * The SQL is raw: the stored generated tsvector, the rank and headline functions, and the containment and
 * overlap operators have no typed form in the query builder. Every statement that builds SQL carries its
 * reason.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { type SQL, sql } from "drizzle-orm";
import { LANGUAGES } from "./language.ts";

export const PAGE_SIZE = 20;
export const MAX_PAGES = 50;

/** The markers `ts_headline` puts around matches; they never occur in stored text. */
const START = "\u0001";
const STOP = "\u0002";

/** The longest snippet of a result without a query, in characters. */
const PLAIN_SNIPPET = 240;

/** Who reads: anonymous visitors see only the entries flagged for them. */
export interface Reader {
	anonymous: boolean;
	/** Meeting types whose public protocols the reader may read. */
	readTypeIds: readonly string[];
	/** Meeting types whose internal parts the reader may read. */
	internalTypeIds: readonly string[];
	/** Plugins that are enabled; the entries of the others are never returned. */
	enabledPluginIds: readonly string[];
}

/** A facet filter: the key, its type and the values (a date range is `[from, to]`, either may be empty). */
export interface FacetFilter {
	key: string;
	type: "enum" | "tags" | "handle" | "date" | "boolean";
	values: readonly string[];
}

export interface QueryInput {
	q: string;
	kinds: readonly string[];
	typeIds: readonly string[];
	from?: string;
	to?: string;
	facets: readonly FacetFilter[];
	/** 1 to `MAX_PAGES`. */
	page: number;
}

/** One part of a snippet: plain text, and whether it matched the query. */
export interface SnippetPart {
	text: string;
	match: boolean;
}

/** A row of a result page, before the kind's label and the link rule are known. */
export interface ResultRow {
	id: number;
	sourceKey: string;
	kind: string;
	access: string;
	title: string;
	url: string;
	linkPermission: string | null;
	date: string | null;
	facets: Record<string, unknown>;
	badges: { label: string; icon: string }[];
	snippet: SnippetPart[];
}

export interface QueryResult {
	rows: ResultRow[];
	/** The number of matching results, over every page. */
	total: number;
	/** The results per kind, over the matching entries (the kind filter is not applied to the counts). */
	counts: Record<string, number>;
}

/** The rows of a statement: the driver (postgres-js) answers with the array of rows itself. */
const rowsOf = <T>(value: unknown): T[] => value as T[];

// raw-sql: an array parameter for the overlap operator, which the builder has no helper for.
const textArray = (values: readonly string[]): SQL =>
	sql`ARRAY[${idList(values)}]::text[]`;

// raw-sql: a list of values for an IN list or an array, each value a parameter.
const idList = (values: readonly (string | number)[]): SQL =>
	sql.join(
		values.map((value) => sql`${value}`),
		sql`, `,
	);

// raw-sql: the enabled plugins' entries (an empty list matches nothing).
const enabledPlugins = (ids: readonly string[]): SQL =>
	ids.length === 0 ? sql`FALSE` : sql`e.plugin_id IN (${idList(ids)})`;

// raw-sql: the anonymous visitor's entries: the flagged ones, of the enabled plugins.
const anonymousVisible = (plugins: SQL): SQL =>
	sql`(${plugins} AND e.anonymous)`;

// raw-sql: the authenticated audience, which every signed-in reader may see.
const authenticatedVisible = (): SQL => sql`e.audience_authenticated`;

// raw-sql: the public protocols of the types a reader may read in public.
const publicVisible = (typeIds: readonly string[]): SQL =>
	sql`(e.access = 'public' AND e.audience_type_ids && ${textArray(typeIds)})`;

// raw-sql: the internal entries of the types a reader may read internally.
const internalVisible = (typeIds: readonly string[]): SQL =>
	sql`(e.access = 'internal' AND e.audience_type_ids && ${textArray(typeIds)})`;

// raw-sql: the enabled plugins AND any of the audience alternatives.
const anyOf = (plugins: SQL, parts: SQL[]): SQL =>
	sql`(${plugins} AND (${sql.join(parts, sql` OR `)}))`;

/**
 * The entries the reader may see, as the policy decides them: the authenticated audiences, the public
 * protocols of the readable types, the internal entries of the internally readable types, and for an
 * anonymous visitor the flagged entries only.
 */
function visibility(reader: Reader): SQL {
	const plugins = enabledPlugins(reader.enabledPluginIds);
	if (reader.anonymous) return anonymousVisible(plugins);
	const parts: SQL[] = [authenticatedVisible()];
	if (reader.readTypeIds.length > 0) {
		parts.push(publicVisible(reader.readTypeIds));
	}
	if (reader.internalTypeIds.length > 0) {
		parts.push(internalVisible(reader.internalTypeIds));
	}
	return anyOf(plugins, parts);
}

// raw-sql: one configuration's branch: the rows in that configuration that match the query.
const branchOf = (language: string, q: string): SQL =>
	sql`(c.language = ${language}::regconfig AND c.tsv @@ websearch_to_tsquery(${language}::regconfig, ${q}))`;

// raw-sql: the disjunction of the per-configuration branches; each branch lets the GIN index serve it.
const textMatch = (q: string): SQL =>
	sql`(${sql.join(
		LANGUAGES.map((language) => branchOf(language, q)),
		sql` OR `,
	)})`;

// raw-sql: a date facet's stored text, bounded below (text that sorts as written).
const dateFrom = (key: string, from: string): SQL =>
	sql`(c.facets->>${key}) >= ${from}`;

// raw-sql: a date facet's stored text, bounded above (text that sorts as written).
const dateTo = (key: string, to: string): SQL =>
	sql`(c.facets->>${key}) <= ${to}`;

// raw-sql: a facet's stored value contains the JSON object of the filter (a list facet holds an array).
// The JSON text is cast through text: a jsonb parameter would be encoded twice by the driver.
const containsFacet = (json: string): SQL =>
	sql`c.facets @> ${json}::text::jsonb`;

// raw-sql: every bound of a date range holds.
const allOf = (parts: SQL[]): SQL => sql`(${sql.join(parts, sql` AND `)})`;

// raw-sql: any of the facet's values matches.
const anyOfFacet = (parts: SQL[]): SQL => sql`(${sql.join(parts, sql` OR `)})`;

/** The condition on one facet's stored value; the filter names at least one bound or value (the action checks). */
function facetCondition(filter: FacetFilter): SQL {
	if (filter.type === "date") {
		const [from = "", to = ""] = filter.values;
		return allOf([
			...(from === "" ? [] : [dateFrom(filter.key, from)]),
			...(to === "" ? [] : [dateTo(filter.key, to)]),
		]);
	}
	return anyOfFacet(
		filter.values.map((value) => {
			const stored: unknown =
				filter.type === "boolean"
					? value === "true"
					: filter.type === "enum"
						? value
						: [value];
			return containsFacet(JSON.stringify({ [filter.key]: stored }));
		}),
	);
}

// raw-sql: the chosen entries under their rank, as the alias `c` the filters name.
const rankedFrom = (chosen: SQL, ranked: SQL): SQL =>
	sql`(SELECT e.*, ${ranked} AS rank FROM ${chosen} e) c`;

// raw-sql: DISTINCT ON picks one entry per source (the internal one first) before any text is matched.
const chosenEntries = (visible: SQL): SQL =>
	sql`(SELECT DISTINCT ON (e.source_key) e.* FROM plugin_builtin_search.search_entry e WHERE ${visible} ORDER BY e.source_key, (e.access = 'internal') DESC)`;

// raw-sql: the rank of a chosen entry in its own configuration, as the generated column has it.
const rankOf = (q: string): SQL =>
	sql`ts_rank_cd(e.tsv, websearch_to_tsquery(e.language, ${q}), 32)`;

// raw-sql: the conjunction of the filters, or TRUE when there are none.
const whereOf = (where: SQL[]): SQL =>
	where.length === 0 ? sql`TRUE` : sql.join(where, sql` AND `);

/** The chosen entries with their rank, and the filters that apply to them except the kind. */
function candidatesOf(
	reader: Reader,
	input: QueryInput,
): { from: SQL; where: SQL } {
	const q = input.q;
	// raw-sql: a constant rank for a listing without a query.
	const ranked = q === "" ? sql`0::real` : rankOf(q);
	const from = rankedFrom(chosenEntries(visibility(reader)), ranked);
	const where: SQL[] = [];
	if (q !== "") where.push(textMatch(q));
	if (input.typeIds.length > 0) {
		where.push(typesOf(input.typeIds));
	}
	if (input.from !== undefined && input.from !== "") {
		where.push(dateAtLeast(input.from));
	}
	if (input.to !== undefined && input.to !== "") {
		where.push(dateAtMost(input.to));
	}
	for (const filter of input.facets) {
		where.push(facetOfKinds(input.kinds, facetCondition(filter)));
	}
	return { from, where: whereOf(where) };
}

// raw-sql: the audience overlaps the requested meeting types.
const typesOf = (typeIds: readonly string[]): SQL =>
	sql`c.audience_type_ids && ${textArray(typeIds)}`;

// raw-sql: the date is at or after the day (dates are stored as text that sorts as written).
const dateAtLeast = (from: string): SQL => sql`c.date >= ${from}`;

// raw-sql: the date is at or before the day (dates are stored as text that sorts as written).
const dateAtMost = (to: string): SQL => sql`c.date <= ${to}`;

// raw-sql: the kind filter: a result has one of the requested kinds.
const kindFilter = (kinds: readonly string[]): SQL =>
	sql`c.kind IN (${idList(kinds)})`;

// raw-sql: a facet holds for the entries of its own kind, so it leaves the counts of the other kinds alone.
const facetOfKinds = (kinds: readonly string[], condition: SQL): SQL =>
	sql`(NOT ${kindFilter(kinds)} OR ${condition})`;

/** The results per kind over the matching candidates. */
async function countsOf(
	tx: PluginDb,
	reader: Reader,
	input: QueryInput,
): Promise<Record<string, number>> {
	const { from, where } = candidatesOf(reader, input);
	// raw-sql: a grouped count over the ranked candidates, a derived table the builder does not name.
	const rows = rowsOf<{ kind: string; n: number }>(
		await tx.execute(
			sql`SELECT c.kind, count(*)::int AS n FROM ${from} WHERE ${where} GROUP BY c.kind`,
		),
	);
	return Object.fromEntries(rows.map((row) => [row.kind, Number(row.n)]));
}

// raw-sql: the order of a page: by rank when there is a query, else by date, the newest first.
const orderOf = (q: string): SQL =>
	q === ""
		? sql`c.date DESC NULLS LAST, c.id DESC`
		: sql`c.rank DESC, c.date DESC NULLS LAST, c.id DESC`;

interface PageRow {
	id: number;
	source_key: string;
	kind: string;
	access: string;
	title: string;
	url: string;
	link_permission: string | null;
	date: string | null;
	facets: unknown;
	badges: unknown;
	total: number;
}

/** One page of results, with the total over all pages. */
async function pageOf(
	tx: PluginDb,
	reader: Reader,
	input: QueryInput,
): Promise<{ rows: ResultRow[]; total: number }> {
	const { from, where } = candidatesOf(reader, input);
	// raw-sql: no kind filter when no kind is requested (TRUE), else the kinds' IN list.
	const kinds = input.kinds.length === 0 ? sql`TRUE` : kindFilter(input.kinds);
	// raw-sql: a page of the candidates with a window count of the total, ordered and paged in the database.
	const found = rowsOf<PageRow>(
		await tx.execute(
			sql`SELECT c.id, c.source_key, c.kind, c.access, c.title, c.url, c.link_permission, c.date, c.facets, c.badges,
			count(*) OVER () AS total
			FROM ${from} WHERE ${where} AND ${kinds}
			ORDER BY ${orderOf(input.q)}
			LIMIT ${PAGE_SIZE} OFFSET ${(input.page - 1) * PAGE_SIZE}`,
		),
	);
	const snippets = await snippetsOf(
		tx,
		found.map((row) => Number(row.id)),
		input.q,
	);
	return {
		total: found.length === 0 ? 0 : Number(found[0]!.total),
		rows: found.map((row) => ({
			id: Number(row.id),
			sourceKey: row.source_key,
			kind: row.kind,
			access: row.access,
			title: row.title,
			url: row.url,
			linkPermission: row.link_permission,
			date: row.date,
			// The driver parses the JSON columns.
			facets: row.facets as ResultRow["facets"],
			badges: row.badges as ResultRow["badges"],
			snippet: snippets.get(Number(row.id))!,
		})),
	};
}

/**
 * The snippets of the page's rows only: a headline with the query when there is one, else the start of the
 * body. The markers are split into parts by `partsOf`; the text itself is never rendered as HTML.
 */
async function snippetsOf(
	tx: PluginDb,
	ids: readonly number[],
	q: string,
): Promise<Map<number, SnippetPart[]>> {
	// Every id has an entry, so a row never lacks its snippet (an empty body gives an empty list).
	const snippets = new Map<number, SnippetPart[]>(ids.map((id) => [id, []]));
	if (ids.length === 0) return snippets;
	// raw-sql: the headline or the body start of the page's rows, one statement for the page.
	const rows = rowsOf<{ id: number; snippet: string }>(
		await tx.execute(q === "" ? headlineFree(ids) : headlineFor(ids, q)),
	);
	for (const row of rows) snippets.set(Number(row.id), partsOf(row.snippet));
	return snippets;
}

// raw-sql: the start of the body of the page's rows, for a listing without a query.
const headlineFree = (ids: readonly number[]): SQL =>
	sql`SELECT e.id, left(e.body, ${PLAIN_SNIPPET}) AS snippet FROM plugin_builtin_search.search_entry e WHERE e.id IN (${idList(ids)})`;

// raw-sql: a headline of the page's rows with the query, marked by private control characters.
const headlineFor = (ids: readonly number[], q: string): SQL => {
	const options = `StartSel=${START},StopSel=${STOP},MaxFragments=1,MaxWords=30,MinWords=12`;
	// raw-sql: the headline statement is built once here and the markers are its own options.
	return sql`SELECT e.id, ts_headline(e.language, e.body, websearch_to_tsquery(e.language, ${q}), ${options}) AS snippet FROM plugin_builtin_search.search_entry e WHERE e.id IN (${idList(ids)})`;
};

/** The text split at the markers: alternating plain and matched parts, with no empty part. */
export function partsOf(text: string): SnippetPart[] {
	const parts: SnippetPart[] = [];
	let match = false;
	let piece = "";
	const flush = () => {
		if (piece !== "") parts.push({ text: piece, match });
		piece = "";
	};
	for (const character of text) {
		if (character === START || character === STOP) {
			flush();
			match = character === START;
		} else {
			piece += character;
		}
	}
	flush();
	return parts;
}

/** Runs a query for a reader: the page, the total and the counts per kind. */
export async function runQuery(
	tx: PluginDb,
	reader: Reader,
	input: QueryInput,
): Promise<QueryResult> {
	const counts = await countsOf(tx, reader, input);
	const { rows, total } = await pageOf(tx, reader, input);
	return { rows, total, counts };
}
