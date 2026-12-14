import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { pluginFile } from "./plugin-file.ts";
import { storedFile } from "./stored-file.ts";

describe("the plugin file table", () => {
	it("refers each plugin file to its stored file by identifier", () => {
		const [foreignKey] = getTableConfig(pluginFile).foreignKeys;
		const { columns, foreignColumns } = foreignKey!.reference();
		expect(columns.map((column) => column.name)).toEqual(["file_id"]);
		expect(foreignColumns.map((column) => column.name)).toEqual(["id"]);
		expect(foreignColumns[0]).toBe(storedFile.id);
	});
});
