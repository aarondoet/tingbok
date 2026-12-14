import { describe, expect, it, vi } from "vitest";
import { runnableRules } from "./engine.ts";

const rule = {
	id: "r1",
	trigger: { kind: "before-start", offset: "PT15M" },
	action: { id: "core/lock-agenda", config: {} },
	enabled: true,
};

describe("runnableRules", () => {
	it("returns the stored rules the engine can run", () => {
		expect(runnableRules([rule])).toEqual([rule]);
	});

	it("logs a stored value that is not a list and returns none", () => {
		const warn = vi.fn();
		expect(runnableRules("not-a-list", { warn })).toEqual([]);
		expect(warn).toHaveBeenCalledWith(
			{},
			"A meeting type's stored rules are not a list",
		);
	});

	it("returns nothing for an absent list, even without a logger", () => {
		expect(runnableRules(undefined)).toEqual([]);
	});
});
