import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	pickTemplate,
	renderTemplate,
	SAMPLES,
	templateProblems,
	type TemplateVariables,
} from "./templates.ts";

const variables: TemplateVariables = {
	protocol: {
		id: "p-1",
		slug: "2026-01-05-board",
		title: "Board",
		date: "2026-01-05",
	},
	type: { name: "Board meeting" },
	access: "internal",
	recipient: { address: "ada@example.org", locale: "de" },
};

describe("renderTemplate", () => {
	it("fills the variables of the mail into the text", async () => {
		expect(
			await renderTemplate(
				"{{ type.name }} on {{ protocol.date }} ({{ access }})",
				variables,
			),
		).toBe("Board meeting on 2026-01-05 (internal)");
	});

	it("does not escape the text, since a mail body is plain text", async () => {
		expect(
			await renderTemplate("{{ protocol.title }} & <b>", {
				...variables,
				protocol: { ...variables.protocol, title: "R&D <x>" },
			}),
		).toBe("R&D <x> & <b>");
	});

	it.each(["include", "render", "layout"])(
		"cannot read the file system: %s does not find a file that exists",
		async (tag) => {
			expect(existsSync("package.json")).toBe(true);
			await expect(
				renderTemplate(`{% ${tag} 'package.json' %}`, variables),
			).rejects.toThrow(/Failed to lookup/);
		},
	);

	it("refuses an unknown filter rather than skipping it", async () => {
		await expect(
			renderTemplate("{{ protocol.title | no_such_filter }}", variables),
		).rejects.toThrow();
	});
});

describe("templateProblems", () => {
	const problemOf = (body: string, sample = SAMPLES.publication) =>
		templateProblems({ en: { subject: "S", body } }, sample).map(
			({ message }) => message,
		);

	it("finds nothing in templates that render, an unknown variable and an empty text among them", () => {
		const text =
			"{% if access == 'public' %}{{ protocol.titel }}{% endif %}{{ agenda }}";
		for (const sample of Object.values(SAMPLES)) {
			expect(problemOf(text, sample)).toEqual([]);
		}
		expect(templateProblems({}, SAMPLES.publication)).toEqual([]);
	});

	it.each([
		[
			"a tag that is not closed",
			"Hello\n{% if access %}",
			/not closed, line:2/,
		],
		["an output that is not closed", "{{ protocol.title", /not closed/],
		["an unknown tag", "{% nope %}", /"nope" not found/],
		["an unknown filter", "{{ access | nope }}", /undefined filter: nope/],
		["an include", "{% include 'package.json' %}", /Failed to lookup/],
		[
			"a loop above the limits",
			"{% for i in (1..99999999) %}{% endfor %}",
			/limit/,
		],
	])("finds %s", (_, body, message) => {
		expect(problemOf(body)).toEqual([expect.stringMatching(message)]);
	});

	it("tries a rule mail with an agenda", () => {
		const body = "{% if agenda %}{% include 'x' %}{% endif %}";
		expect(problemOf(body)).toEqual([]);
		expect(problemOf(body, SAMPLES.rule)).toHaveLength(1);
	});

	it("names the language and the text of every problem", () => {
		expect(
			templateProblems(
				{
					en: { subject: "{{", body: "Fine" },
					de: { subject: "Gut", body: "{% if %}" },
				},
				SAMPLES.publication,
			),
		).toMatchObject([
			{ language: "en", field: "subject" },
			{ language: "de", field: "body" },
		]);
	});
});

describe("pickTemplate", () => {
	const en = { subject: "Minutes", body: "Attached." };
	const de = { subject: "Protokoll", body: "Anbei." };

	it("uses the recipient's language when that template is complete", () => {
		expect(pickTemplate({ en, de }, "de")).toEqual({ locale: "de", ...de });
	});

	it("falls back to English when the recipient's language is missing or incomplete", () => {
		expect(pickTemplate({ en }, "de")).toEqual({ locale: "en", ...en });
		expect(
			pickTemplate({ en, de: { subject: "", body: "Anbei." } }, "de"),
		).toEqual({ locale: "en", ...en });
	});

	it("uses English for a language the instance does not offer", () => {
		expect(pickTemplate({ en }, "fr")).toEqual({ locale: "en", ...en });
	});

	it("uses the language a regional one belongs to, and the region's own when it has one", () => {
		const fr = { subject: "Compte rendu", body: "Ci-joint." };
		expect(pickTemplate({ en, fr }, "fr-CA")).toEqual({ locale: "fr", ...fr });
		expect(pickTemplate({ en, fr, "fr-CA": de }, "fr-CA")).toEqual({
			locale: "fr-CA",
			...de,
		});
	});

	it("uses German when English is not complete, for a recipient of either language", () => {
		expect(pickTemplate({ de }, "en")).toEqual({ locale: "de", ...de });
		expect(pickTemplate({ de }, "fr")).toEqual({ locale: "de", ...de });
		expect(
			pickTemplate({ en: { subject: "Minutes", body: "" }, de }, "en"),
		).toEqual({ locale: "de", ...de });
	});

	it("has no template when no language has a complete one", () => {
		expect(
			pickTemplate({ en: { subject: "", body: "" } }, "en"),
		).toBeUndefined();
		expect(pickTemplate({}, "en")).toBeUndefined();
	});
});
