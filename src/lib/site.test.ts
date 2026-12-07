import { expect, it } from "vitest";
import { documentTitle, documentTitleOf, SITE_NAME } from "./site.ts";

it("appends the site name to a page's title", () => {
	expect(documentTitle("Home")).toBe(`Home · ${SITE_NAME}`);
});

it("uses the site name alone for a page without a title", () => {
	expect(documentTitle()).toBe("Tingbok");
	expect(documentTitle("")).toBe("Tingbok");
});

it("titles a page from its load data, or with the site name alone", () => {
	expect(documentTitleOf({ title: () => "Home" })).toBe(`Home · ${SITE_NAME}`);
	expect(documentTitleOf({})).toBe(SITE_NAME);
});
