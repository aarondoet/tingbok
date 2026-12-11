import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the meeting types list's page", () => {
	it("is titled Meeting types and keeps the data of its server load", () => {
		const data = load({ data: { types: [] } } as never) as {
			title: () => string;
			types: unknown[];
		};
		expect(data.title()).toBe("Meeting types");
		expect(data.types).toEqual([]);
	});
});
