import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { apiKey } from "./api-key.ts";

describe("the API key table's creator link", () => {
	it("points at the user who created the key and is cleared when that user goes", () => {
		const { foreignKeys } = getTableConfig(apiKey);
		expect(foreignKeys).toHaveLength(1);
		const [link] = foreignKeys;
		const { columns, foreignColumns } = link!.reference();
		expect(columns.map((column) => column.name)).toEqual(["created_by_id"]);
		expect(foreignColumns.map((column) => column.name)).toEqual(["id"]);
		expect(link!.onDelete).toBe("set null");
	});
});
