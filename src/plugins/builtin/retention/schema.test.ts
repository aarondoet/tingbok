import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { hold, mark, policy, run } from "./schema.ts";

describe("the tables of the plugin", () => {
	it("are in its own schema, with one rule per place and one mark per record", () => {
		for (const table of [hold, mark, policy, run]) {
			expect(getTableConfig(table).schema).toBe("plugin_builtin_retention");
		}
		const keyOf = (table: typeof mark | typeof policy) =>
			getTableConfig(table).primaryKeys[0]!.columns.map(({ name }) => name);
		expect(keyOf(policy)).toEqual(["dataset", "type_id", "status"]);
		expect(keyOf(mark)).toEqual(["dataset", "record_id"]);
		expect(
			getTableConfig(run).indexes.map((index) => index.config.name),
		).toEqual(["run_unfinished", "run_started_idx"]);
	});
});
