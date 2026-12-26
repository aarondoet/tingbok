import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	pickTemplate,
	renderTemplate,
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
