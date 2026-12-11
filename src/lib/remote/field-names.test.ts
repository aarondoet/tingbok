import { describe, expect, it } from "vitest";
import { namerOf } from "./field-names.ts";

describe("the names of a remote form's fields", () => {
	it("appends the suffix SvelteKit gives the form's fields to every path", () => {
		// The form's `as()` names its `name` field `name/<form id>`.
		const field = { as: (type: "text") => ({ name: `name/${type}-form-7` }) };
		const named = namerOf("name", field);
		expect(named("access.public[]")).toBe("access.public[]/text-form-7");
		expect(named("agendaStart[0].title")).toBe(
			"agendaStart[0].title/text-form-7",
		);
	});
});
