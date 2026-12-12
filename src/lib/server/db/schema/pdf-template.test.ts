import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { meetingType } from "./meeting-types.ts";
import {
	pdfTemplate,
	pdfTemplateAsset,
	pdfTemplateVersion,
} from "./pdf-template.ts";

describe("the template tables", () => {
	it("link versions to templates, assets to versions and files, and types to templates", () => {
		const targets = (table: Parameters<typeof getTableConfig>[0]) =>
			getTableConfig(table).foreignKeys.map((key) => {
				const reference = key.reference();
				return `${reference.columns.map((c) => c.name)}>${getTableConfig(reference.foreignTable).name}`;
			});
		expect(targets(pdfTemplateVersion)).toEqual([
			"template_id>pdf_template",
			"created_by>user",
		]);
		expect(targets(pdfTemplateAsset)).toEqual([
			"version>pdf_template_version",
			"file_id>stored_file",
		]);
		expect(targets(meetingType)).toEqual(["template_id>pdf_template"]);
		expect(getTableConfig(pdfTemplate).name).toBe("pdf_template");
	});
});
