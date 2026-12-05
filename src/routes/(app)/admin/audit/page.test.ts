import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the audit viewer's page", () => {
	it("is titled Audit log and keeps the data of its server load", () => {
		const data = load({ data: { entries: [] } } as never) as {
			title: () => string;
			entries: unknown[];
		};
		expect(data.title()).toBe("Audit log");
		expect(data.entries).toEqual([]);
	});
});
