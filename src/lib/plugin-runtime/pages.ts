/*
 * The data a client page gets from the server, so that it works without JavaScript. A plugin names the
 * action that answers a page (`defineServer({ manifest, pages })`); the host runs it with the page's query
 * parameters as input, through the same checks as a call from the client (the input's schema, the
 * action's permission, one transaction on the plugin's connection), and hands the output to the page.
 * A visit without a query runs the page's `initial` action, if it names one, and nothing otherwise. A refusal with a reason
 * (`ActionAbort`) is a notice on the page; any other refusal ends the request as it does for an action.
 */
import { isHttpError } from "@sveltejs/kit";
import type { PluginId } from "@tingbok/plugin-sdk";
import { ERROR_STATUS } from "#lib/errors.ts";
import { callAction, type CallActionOptions } from "./actions.ts";
import { serverEntries } from "./bundled.ts";

/** The data of a page: its parameters, the output of its action and the reason it was not run, if any. */
export interface PageData {
	params: Record<string, string>;
	output?: unknown;
	notice?: string;
}

/** The entries the page's plugin is set up from (the bundled ones by default). */
type Entries = ReturnType<typeof serverEntries>;

export interface PageDataOptions extends Omit<
	CallActionOptions,
	"plugin" | "name" | "input"
> {
	plugin: PluginId;
	/** The route path of the page within its plugin (`/` for the page itself). */
	path: string;
	search: URLSearchParams;
	/** The enabled plugins; a page of a disabled plugin loads nothing. */
	active: readonly PluginId[];
	entries?: Entries;
}

/**
 * The action a page of a plugin loads its data with, or `undefined` when the page loads none: `load` for a
 * request with parameters, `initial` for one without.
 */
export function pageLoadOf(
	entries: Entries,
	plugin: PluginId,
	path: string,
	hasParams: boolean,
): string | undefined {
	const entry = entries.find((candidate) => candidate.id === plugin);
	const page = entry?.entry.pages?.[path];
	return hasParams ? page?.load : page?.initial;
}

/** The parameters of a URL; one that is there several times (ticked boxes) becomes a text with commas. */
const paramsOf = (search: URLSearchParams): Record<string, string> =>
	Object.fromEntries(
		[...new Set(search.keys())].map((key) => {
			const values = search.getAll(key);
			return [
				key,
				values.length === 1
					? values[0]!
					: values.filter((value) => value !== "").join(","),
			];
		}),
	);

/** The data of a page, from its query parameters and the action that answers them. */
export async function loadPageData({
	entries = serverEntries(),
	active,
	search,
	path,
	...call
}: PageDataOptions): Promise<PageData> {
	const params = paramsOf(search);
	const load = pageLoadOf(entries, call.plugin, path, search.size > 0);
	if (load === undefined || !active.includes(call.plugin)) return { params };
	try {
		const output = await callAction({ ...call, name: load, input: params });
		return { params, output };
	} catch (caught) {
		if (
			isHttpError(caught) &&
			caught.status === ERROR_STATUS["action-refused"] &&
			typeof (caught.body as { message?: unknown }).message === "string"
		) {
			return {
				params,
				notice: (caught.body as { message: string }).message,
			};
		}
		throw caught;
	}
}

/** The route path of a page from the `[...path]` parameter of its URL. */
export const pathOfPage = (path: string | undefined): string =>
	`/${path ?? ""}`;
