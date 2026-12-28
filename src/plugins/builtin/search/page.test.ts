import { describe, expect, it } from "vitest";
import { listOf, pageHref } from "./page.ts";
import { queryParams } from "./actions.ts";
import { partsOf } from "./query.ts";
import * as v from "valibot";

describe("pageHref", () => {
	it("keeps the non-empty parameters and adds the page", () => {
		expect(
			pageHref("/x/builtin/search", { q: "rat", kind: "", from: "" }, 3),
		).toBe("/x/builtin/search?q=rat&page=3");
	});

	it("encodes the values", () => {
		expect(pageHref("/p", { q: "a b&c" }, 1)).toBe("/p?q=a+b%26c&page=1");
	});
});

describe("listOf", () => {
	it("splits at commas, without spaces and empty values", () => {
		expect(listOf(" a, b,,c ")).toEqual(["a", "b", "c"]);
		expect(listOf("")).toEqual([]);
	});
});

describe("partsOf", () => {
	it("splits matched text from the rest without empty parts", () => {
		const text = "\u0001Rat\u0002 and \u0001mice\u0002";
		expect(partsOf(text)).toEqual([
			{ text: "Rat", match: true },
			{ text: " and ", match: false },
			{ text: "mice", match: true },
		]);
	});

	it("returns plain text as one part and nothing for an empty text", () => {
		expect(partsOf("plain")).toEqual([{ text: "plain", match: false }]);
		expect(partsOf("")).toEqual([]);
		expect(partsOf("\u0001\u0002")).toEqual([]);
	});
});

describe("queryParams", () => {
	it("accepts the flat parameters and keeps facet keys", () => {
		const parsed = v.parse(queryParams, {
			q: "rat",
			kind: "builtin:todos/todo",
			from: "2026-01-01",
			"facet.status": "open",
		});
		expect(parsed.page).toBe("1");
		expect(parsed.q).toBe("rat");
		expect(parsed["facet.status"]).toBe("open");
	});

	it("refuses a date that is not ISO and a query over 200 characters", () => {
		expect(() => v.parse(queryParams, { from: "1.1.2026" })).toThrow();
		expect(() => v.parse(queryParams, { q: "x".repeat(201) })).toThrow();
	});
});
