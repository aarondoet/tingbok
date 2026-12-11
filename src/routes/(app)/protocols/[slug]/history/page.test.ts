import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the history page", () => {
	it("is titled with its meeting type and date and keeps the data of its server load", () => {
		const data = load({
			data: { id: "1", typeName: "Board", date: "2026-12-24" },
		} as never) as { title: () => string; id: string };
		expect(data.title()).toBe("History of Board, 2026-12-24");
		expect(data.id).toBe("1");
	});
});
