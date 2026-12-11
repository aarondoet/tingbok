import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the meeting type settings page", () => {
	it("is titled with the type's name and keeps the data of its server load", () => {
		const data = load({
			data: { id: "1", name: "Council" },
		} as never) as { title: () => string; id: string };
		expect(data.title()).toBe("Meeting type: Council");
		expect(data.id).toBe("1");
	});
});
