import { expect, it } from "vitest";
import { documentTitle, SITE_NAME } from "./site.ts";

it("appends the site name to a page's title", () => {
	expect(documentTitle("Home")).toBe(`Home · ${SITE_NAME}`);
});

it("uses the site name alone for a page without a title", () => {
	expect(documentTitle()).toBe("Tingbok");
	expect(documentTitle("")).toBe("Tingbok");
});
