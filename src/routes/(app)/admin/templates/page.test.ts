import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the template list's page", () => {
	it("is titled PDF templates and keeps the data of its server load", () => {
		const data = load({ data: { templates: [] } } as never) as {
			title: () => string;
			templates: unknown[];
		};
		expect(data.title()).toBe("PDF templates");
		expect(data.templates).toEqual([]);
	});
});
