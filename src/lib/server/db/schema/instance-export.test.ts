import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { instanceExport } from "./instance-export.ts";

it("keeps an export without its requester, and never loses its file", () => {
	const keys = getTableConfig(instanceExport).foreignKeys.map((key) => ({
		column: key.reference().columns[0]!.name,
		onDelete: key.onDelete,
	}));
	expect(keys).toEqual([
		{ column: "requested_by", onDelete: "set null" },
		{ column: "file_id", onDelete: "no action" },
	]);
});
