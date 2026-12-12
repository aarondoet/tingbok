import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the search engines page", () => {
	it("is titled and keeps the data of its server load", () => {
		const data = load({ data: { siteName: "Club" } } as never) as {
			title: () => string;
			siteName: string;
		};
		expect(data.title()).toBe("Search engines and sharing");
		expect(data.siteName).toBe("Club");
	});
});
