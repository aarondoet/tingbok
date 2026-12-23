import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { approval, meeting, meetingsSchema } from "./schema.ts";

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

describe("the approval table", () => {
	it("keys a row by its protocol and holds its invariants as checks", () => {
		const config = getTableConfig(approval);
		expect(config.schema).toBe("plugin_builtin_meetings");
		expect(config.columns.find((column) => column.primary)?.name).toBe(
			"protocol_id",
		);
		expect(config.checks.map((check) => check.name).sort()).toEqual([
			"approval_approving_protocol",
			"approval_hash",
			"approval_kind",
			"approval_meeting_date",
			"approval_present",
			"approval_reference",
		]);
		expect(config.indexes.map((index) => index.config.name).sort()).toEqual([
			"approval_approving_protocol_id",
			"approval_motion_id",
		]);
	});
});
