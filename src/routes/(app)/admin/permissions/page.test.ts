import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the permissions overview's page", () => {
	it("is titled Permissions and keeps the data of its server load", () => {
		const data = load({ data: { overview: "data" } } as never) as {
			title: () => string;
			overview: string;
		};
		expect(data.title()).toBe("Permissions");
		expect(data.overview).toBe("data");
	});
});
