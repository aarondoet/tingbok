import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { typeSettings } from "./manifest.ts";

const recipients = [{ target: "board@example.org" }];
const complete = { subject: "Minutes", body: "Attached." };

/** The messages of the issues the type settings report for a value, or `[]` when it is valid. */
function issuesOf(value: unknown): string[] {
	const result = v.safeParse(typeSettings as v.GenericSchema, value);
	return result.success ? [] : result.issues.map((issue) => issue.message);
}

describe("the type settings", () => {
	it("need one complete template while the type has recipients, in either language", () => {
		expect(issuesOf({ recipients, templates: { en: complete } })).toEqual([]);
		expect(issuesOf({ recipients, templates: { de: complete } })).toEqual([]);
		expect(issuesOf({ recipients, templates: {} })).toHaveLength(1);
		expect(
			issuesOf({
				recipients,
				templates: { en: { subject: "", body: "Attached." } },
			}),
		).toHaveLength(1);
	});

	it("need no template for a type without recipients", () => {
		expect(issuesOf({ recipients: [], templates: {} })).toEqual([]);
		expect(issuesOf({})).toEqual([]);
	});
});
