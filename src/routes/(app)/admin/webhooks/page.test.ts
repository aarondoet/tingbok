import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the webhooks page's title", () => {
	it("is titled Webhooks and keeps the data of its server load", () => {
		const data = load({ data: { kept: "data" } } as never) as {
			title: () => string;
			kept: string;
		};
		expect(data.title()).toBe("Webhooks");
		expect(data.kept).toBe("data");
	});
});
