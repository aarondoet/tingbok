/*
 * The data a search page gets from the server (the same for the signed-in and the anonymous page): the
 * parameters of the request and, when the query ran, its results.
 */
import type { ResultsDto } from "./actions.ts";

export interface SearchPageData {
	/** The request's parameters, as the form shows them. */
	params: Record<string, string>;
	/** The results of the request, when there was a query to run. */
	results?: ResultsDto;
	/** The reason the query was not run (no query, or a refusal), as a message key. */
	notice?: string;
}

/** The parameters of a page's URL, as flat strings. */
export function paramsOf(search: URLSearchParams): Record<string, string> {
	return Object.fromEntries(search);
}

/** The URL of another page of the same query. */
export function pageHref(
	base: string,
	params: Record<string, string>,
	page: number,
): string {
	const search = new URLSearchParams(
		Object.entries({ ...params, page: String(page) }).filter(
			([, value]) => value !== "",
		),
	);
	return `${base}?${search.toString()}`;
}
