/*
 * The data a search page gets from the server (the same for the signed-in and the public page): the
 * parameters of the request and, when the query ran, its results (the output of the `query` action).
 */
import type { ResultsDto } from "./actions.ts";

export interface SearchPageData {
	/** The request's parameters, as the form shows them. */
	params: Record<string, string>;
	/** The results of the request, when there was a query to run. */
	output?: ResultsDto;
	/** The reason the query was not run (a refusal with its reason), shown to the visitor. */
	notice?: string;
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
