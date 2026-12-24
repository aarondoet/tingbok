import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the confirmation page of deleting a protocol", () => {
	it("is titled with the question and keeps the data of its server load", () => {
		const data = load({
			data: { id: "1", typeName: "Board", date: "2026-12-24" },
		} as never) as { title: () => string; id: string };
		expect(data.title()).toBe("Delete Board, 2026-12-24?");
		expect(data.id).toBe("1");
	});
});
