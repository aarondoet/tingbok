import { error } from "@sveltejs/kit";
import type { PluginId } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ERROR_STATUS } from "#lib/errors.ts";
import { callAction } from "./actions.ts";
import { loadPageData, pageLoadOf, pathOfPage } from "./pages.ts";

vi.mock("./actions.ts", () => ({ callAction: vi.fn() }));

const SEARCH = "builtin:search" as PluginId;
const FORM = "builtin:form" as PluginId;
const entries = [
	{
		id: SEARCH,
		entry: { actions: {}, pages: { "/": { load: "query" } } },
	},
	{ id: "builtin:plain" as PluginId, entry: { actions: {} } },
	{
		id: FORM,
		entry: {
			actions: {},
			pages: { "/": { load: "query", initial: "filters" } },
		},
	},
] as never;

const options = (search: string, extra: Record<string, unknown> = {}) =>
	({
		entries,
		plugin: SEARCH,
		path: "/",
		search: new URLSearchParams(search),
		active: [SEARCH],
		registrations: {},
		transact: async () => undefined,
		actor: { kind: "anonymous" },
		policy: {},
		protocolRef: async () => undefined,
		meetingTypeRef: async () => undefined,
		...extra,
	}) as never;

const refusal = (message: string) => {
	try {
		error(ERROR_STATUS["action-refused"], {
			code: "action-refused",
			message,
		} as never);
	} catch (caught) {
		return caught;
	}
	throw new Error("unreachable");
};

describe("pageLoadOf", () => {
	it("names the action of a declared page and nothing else", () => {
		expect(pageLoadOf(entries, SEARCH, "/", true)).toBe("query");
		expect(pageLoadOf(entries, SEARCH, "/other", true)).toBeUndefined();
		expect(
			pageLoadOf(entries, "builtin:plain" as PluginId, "/", true),
		).toBeUndefined();
		expect(
			pageLoadOf(entries, "builtin:none" as PluginId, "/", true),
		).toBeUndefined();
	});

	it("names the initial action, if there is one, for a request without parameters", () => {
		expect(pageLoadOf(entries, FORM, "/", false)).toBe("filters");
		expect(pageLoadOf(entries, FORM, "/", true)).toBe("query");
		expect(pageLoadOf(entries, SEARCH, "/", false)).toBeUndefined();
	});
});

describe("loadPageData", () => {
	it("runs the page's action with the query parameters as its input", async () => {
		vi.mocked(callAction).mockResolvedValueOnce({ total: 3 });
		const data = await loadPageData(options("q=rat&kind="));
		expect(data).toEqual({
			params: { q: "rat", kind: "" },
			output: { total: 3 },
		});
		expect(callAction).toHaveBeenLastCalledWith(
			expect.objectContaining({
				plugin: SEARCH,
				name: "query",
				input: { q: "rat", kind: "" },
			}),
		);
	});

	it("joins a parameter that is there several times, without its empty values", async () => {
		vi.mocked(callAction).mockResolvedValueOnce({});
		const data = await loadPageData(
			options("kind=a&q=x%2Cy&kind=&kind=b&tag=&tag="),
		);
		expect(data.params).toEqual({ kind: "a,b", q: "x,y", tag: "" });
	});

	it("runs the initial action for a visit without query parameters", async () => {
		vi.mocked(callAction).mockResolvedValueOnce({ kinds: [] });
		expect(
			await loadPageData(options("", { plugin: FORM, active: [FORM] })),
		).toEqual({ params: {}, output: { kinds: [] } });
		expect(callAction).toHaveBeenLastCalledWith(
			expect.objectContaining({ plugin: FORM, name: "filters", input: {} }),
		);
	});

	it("runs nothing for a page without query parameters", async () => {
		vi.mocked(callAction).mockClear();
		expect(await loadPageData(options(""))).toEqual({ params: {} });
		expect(callAction).not.toHaveBeenCalled();
	});

	it("runs nothing for a page that declares no load, or for a disabled plugin", async () => {
		vi.mocked(callAction).mockClear();
		expect(await loadPageData(options("q=x", { path: "/nope" }))).toEqual({
			params: { q: "x" },
		});
		expect(await loadPageData(options("q=x", { active: [] }))).toEqual({
			params: { q: "x" },
		});
		expect(callAction).not.toHaveBeenCalled();
	});

	it("shows a refusal with its reason as a notice", async () => {
		vi.mocked(callAction).mockRejectedValueOnce(
			refusal("Enter a search text or choose a filter."),
		);
		expect(await loadPageData(options("q="))).toEqual({
			params: { q: "" },
			notice: "Enter a search text or choose a filter.",
		});
	});

	it("passes other refusals on, as an action does", async () => {
		const failure = new Error("boom");
		vi.mocked(callAction).mockRejectedValueOnce(failure);
		await expect(loadPageData(options("q=x"))).rejects.toBe(failure);
	});
});

describe("pathOfPage", () => {
	it("is the page's route path", () => {
		expect(pathOfPage(undefined)).toBe("/");
		expect(pathOfPage("")).toBe("/");
		expect(pathOfPage("tasks/4")).toBe("/tasks/4");
	});
});
