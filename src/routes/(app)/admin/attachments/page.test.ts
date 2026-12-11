import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the attachment limits' page", () => {
	it("is titled Attachments and keeps the data of its server load", () => {
		const data = load({ data: { maxMegabytes: 25 } } as never) as {
			title: () => string;
			maxMegabytes: number;
		};
		expect(data.title()).toBe("Attachments");
		expect(data.maxMegabytes).toBe(25);
	});
});
