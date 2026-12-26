import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { ruleMailConfig, typeSettings } from "./manifest.ts";

const recipients = [{ target: "board@example.org" }];
const complete = { subject: "Minutes", body: "Attached." };

/** The messages of the issues a schema reports for a value, or `[]` when it is valid. */
function issuesOf(
	value: unknown,
	schema: v.GenericSchema = typeSettings as v.GenericSchema,
): string[] {
	const result = v.safeParse(schema, value);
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

	it("stay readable with a stored template that cannot be rendered", () => {
		const broken = { subject: "Minutes", body: "{% if %}" };
		expect(issuesOf({ recipients, templates: { en: broken } })).toEqual([]);
	});
});

describe("the config of a rule mail", () => {
	const ofRule = (value: unknown) =>
		issuesOf(value, ruleMailConfig as v.GenericSchema);

	it("needs one complete template while it has recipients", () => {
		expect(ofRule({ recipients, templates: { en: complete } })).toEqual([]);
		expect(ofRule({ recipients, templates: {} })).toHaveLength(1);
		expect(ofRule({})).toEqual([]);
	});

	it("refuses a template that cannot be rendered, in every language, once the engine is loaded", async () => {
		const broken = { subject: "Minutes", body: "{{ agenda" };
		// Browsers load the manifest: it must not bring the template engine with it.
		expect(ofRule({ recipients, templates: { en: broken } })).toEqual([]);
		await import("./templates.ts");
		for (const templates of [{ en: complete, de: broken }, { en: broken }]) {
			expect(ofRule({ recipients, templates })).toEqual([
				"A template of the rule cannot be rendered.",
			]);
		}
	});
});
