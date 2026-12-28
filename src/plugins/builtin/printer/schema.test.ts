import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { printJob } from "./schema.ts";
import { FINAL_STATES, PRINT_JOB_STATES } from "./states.ts";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

describe("the print job table", () => {
	it("lives in the plugin's schema, keyed by id, and indexes the requester and the state", () => {
		const config = getTableConfig(printJob);
		expect(config.schema).toBe("plugin_builtin_printer");
		expect(config.primaryKeys).toHaveLength(0);
		expect(config.columns.find((column) => column.primary)?.name).toBe("id");
		expect(config.indexes.map((index) => index.config.name)).toEqual([
			"print_job_requested_by_idx",
			"print_job_state_idx",
		]);
	});

	it("names every state, and the final ones among them", () => {
		expect(PRINT_JOB_STATES).toEqual(
			expect.arrayContaining(["queued", "submitted", "unknown"]),
		);
		for (const state of FINAL_STATES) {
			expect(PRINT_JOB_STATES).toContain(state);
		}
		expect(FINAL_STATES).not.toContain("queued");
	});
});
