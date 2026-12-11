import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the new protocol page", () => {
	it("is titled New protocol", () => {
		const data = load({ data: { types: [] } } as never) as {
			title: () => string;
		};
		expect(data.title()).toBe("New protocol");
	});
});
