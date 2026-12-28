import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { importedProtocol, newNumber } from "./schema.ts";

it("remembers each protocol once, and one number here for each in the files", () => {
	const protocols = getTableConfig(importedProtocol);
	expect(protocols.schema).toBe("plugin_tingbok_import");
	expect(
		protocols.columns
			.filter(({ primary, isUnique }) => primary || isUnique)
			.map(({ name }) => name),
	).toEqual(["key", "protocol_id"]);
	expect(protocols.checks.map(({ name }) => name)).toEqual([
		"imported_protocol_state",
	]);
	expect(protocols.indexes.map(({ config }) => config.name)).toEqual([
		"imported_protocol_batch",
	]);
	const [key] = getTableConfig(newNumber).primaryKeys;
	expect(key!.columns.map(({ name }) => name)).toEqual(["batch_id", "source"]);
});
