import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { meeting, meetingsSchema } from "./schema.ts";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

describe("the meeting table", () => {
	it("keys a row by the meeting's identity, in the plugin's own schema", () => {
		const config = getTableConfig(meeting);
		expect(config.schema).toBe("plugin_builtin_meetings");
		expect(config.primaryKeys).toHaveLength(0);
		expect(config.columns.find((column) => column.primary)?.name).toBe("id");
		expect(meetingsSchema.schemaName).toBe("plugin_builtin_meetings");
	});
});
