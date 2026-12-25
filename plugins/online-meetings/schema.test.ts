import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { roomKey } from "./schema.ts";

it("keeps a single key, in the schema of the plugin", () => {
	const table = getTableConfig(roomKey);
	expect(table.schema).toBe("plugin_tingbok_online-meetings");
	expect(table.checks.map(({ name }) => name)).toEqual(["room_key_single"]);
	expect(table.columns.find(({ primary }) => primary)?.name).toBe("single");
});
