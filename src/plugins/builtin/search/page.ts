/*
 * The data a search page gets from the server (the same for the signed-in and the public page): the
 * parameters of the request and the results of its query (the `query` action), or only the filters for a visit
 * without parameters (the `filters` action).
 */
import type { FiltersDto, ResultsDto } from "./actions.ts";

export interface SearchPageData {
	/** The request's parameters, as the form shows them. */
	params: Record<string, string>;
	/** The filters, with the results of the request when there was a query to run. */
	output?: FiltersDto | ResultsDto;
	/** The reason the query was not run (a refusal with its reason), shown to the visitor. */
	notice?: string;
}

/** The values of a parameter that holds a list. */
export const listOf = (text: string): string[] =>
	text
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part !== "");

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
