import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the protocol list page", () => {
	it("is titled Protocols and keeps the data of its server load", () => {
		const data = load({ data: { rows: [] } } as never) as {
			title: () => string;
			rows: unknown[];
		};
		expect(data.title()).toBe("Protocols");
		expect(data.rows).toEqual([]);
	});
});
