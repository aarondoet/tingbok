import { describe, expect, it } from "vitest";
import { load } from "./+page.ts";

describe("the template editor's page", () => {
	it("is titled with the template's name", () => {
		const data = load({ data: { name: "Letterhead" } } as never) as {
			title: () => string;
		};
		expect(data.title()).toBe("Letterhead");
	});
});
