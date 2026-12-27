import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { perLanguage } from "./per-language.ts";

describe("perLanguage", () => {
	const schema = perLanguage(v.object({ subject: v.optional(v.string(), "") }));

	it("holds a value for each language, with the defaults of its fields", () => {
		expect(v.parse(schema, { de: { subject: "Hallo" }, "pt-BR": {} })).toEqual({
			de: { subject: "Hallo" },
			"pt-BR": { subject: "" },
		});
	});

	it("refuses a key that is no canonical language tag", () => {
		for (const tag of ["pt_BR", "DE", "", "not a tag"]) {
			expect(v.safeParse(schema, { [tag]: {} }).success).toBe(false);
		}
	});
});
