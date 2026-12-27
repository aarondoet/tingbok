import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { attachmentText, searchEntry } from "./schema.ts";

describe("the entry's weighted text vector", () => {
	it("is generated from the title, the headings and the body in the row's own language", () => {
		const { generated } = searchEntry.tsv as unknown as {
			generated: { as: () => Parameters<PgDialect["sqlToQuery"]>[0] };
		};
		const { sql } = new PgDialect().sqlToQuery(generated.as());
		expect(sql).toContain("setweight");
		expect(sql).toContain('"language"');
		expect(sql).toContain('"title"');
		expect(sql).toContain('"headings"');
		expect(sql).toContain('"body"');
	});
});

describe("the tables' indexes", () => {
	it("declares the unique source key and access, and the search indexes", () => {
		const { indexes } = getTableConfig(searchEntry);
		expect(indexes.map((index) => index.config.name)).toContain(
			"search_entry_source_access",
		);
		expect(
			getTableConfig(attachmentText).indexes.map(({ config }) => config.name),
		).toEqual(["attachment_text_protocol"]);
	});
});
