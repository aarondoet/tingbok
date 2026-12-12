import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import {
	CreateTemplate,
	PreviewTemplate,
	RemoveTemplateAsset,
	SaveTemplate,
} from "./templates.schema.ts";

useLocale("en");

const id = "00000000-0000-4000-8000-000000000001";
const texts = { html: "a", css: "b", header: "c", footer: "d" };

describe("the template forms", () => {
	it("trims the name and refuses an empty or a long one", () => {
		expect(v.parse(CreateTemplate, { name: "  Mine " })).toEqual({
			name: "Mine",
		});
		for (const name of ["  ", "x".repeat(81)]) {
			const result = v.safeParse(CreateTemplate, { name });
			expect(result.success).toBe(false);
			expect(result.issues![0]!.message).toContain("1 to 80");
		}
	});

	it("takes the four texts, however long up to the limit", () => {
		expect(v.parse(SaveTemplate, { id, name: "X", ...texts })).toMatchObject(
			texts,
		);
		expect(v.parse(PreviewTemplate, { id, ...texts })).toMatchObject(texts);
		expect(
			v.safeParse(PreviewTemplate, { id, ...texts, html: "x".repeat(200_001) })
				.success,
		).toBe(false);
	});

	it("takes only a valid asset name", () => {
		expect(
			v.safeParse(RemoveTemplateAsset, { id, name: "logo_1" }).success,
		).toBe(true);
		expect(v.safeParse(RemoveTemplateAsset, { id, name: "Logo" }).success).toBe(
			false,
		);
	});
});
