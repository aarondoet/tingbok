import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isRuleActionId, ruleAction } from "./catalogue.ts";
import { offsetOfMinutes, StoredRule, StoredRules } from "./values.ts";
import { ruleRowsOf } from "./form.ts";

const rule = {
	id: "r1",
	trigger: { kind: "before-start", offset: "PT15M" },
	action: { id: "core/lock-agenda", config: {} },
	enabled: true,
};

describe("stored rules", () => {
	it("accepts a rule with a non-negative offset", () => {
		expect(v.safeParse(StoredRule, rule).success).toBe(true);
		expect(
			v.safeParse(StoredRule, { ...rule, trigger: { kind: "on-create" } })
				.success,
		).toBe(true);
	});

	it("refuses an offset that is negative or not an ISO duration", () => {
		expect(
			v.safeParse(StoredRule, {
				...rule,
				trigger: { kind: "before-start", offset: "-PT1H" },
			}).success,
		).toBe(false);
		expect(
			v.safeParse(StoredRule, {
				...rule,
				trigger: { kind: "before-start", offset: "soon" },
			}).success,
		).toBe(false);
	});

	it("accepts a plugin's trigger with its config", () => {
		const trigger = { kind: "example:quorum/reached", config: { least: 5 } };
		expect(v.parse(StoredRule, { ...rule, trigger }).trigger).toEqual(trigger);
		expect(ruleRowsOf([{ ...rule, trigger }])).toMatchObject([
			{ kind: trigger.kind, triggerConfig: { least: 5 } },
		]);
	});

	it("refuses an unknown trigger kind and a missing identifier", () => {
		expect(
			v.safeParse(StoredRule, {
				...rule,
				trigger: { kind: "at-noon" },
			}).success,
		).toBe(false);
		expect(v.safeParse(StoredRule, { ...rule, id: "" }).success).toBe(false);
	});

	it("parses a list of rules", () => {
		expect(v.safeParse(StoredRules, [rule]).success).toBe(true);
		expect(v.safeParse(StoredRules, "nope").success).toBe(false);
	});

	it("writes an offset as an ISO duration of whole minutes", () => {
		expect(offsetOfMinutes(90)).toBe("PT90M");
	});
});

describe("actions", () => {
	it("knows the core actions and their configs", () => {
		expect(isRuleActionId("core/lock-agenda")).toBe(true);
		expect(isRuleActionId("core/unknown")).toBe(false);
		expect(isRuleActionId("constructor")).toBe(false);
		const config = ruleAction("core/lock-agenda")!.config;
		expect(v.safeParse(config, {}).success).toBe(true);
		expect(v.safeParse(config, { extra: 1 }).success).toBe(false);
	});
});

describe("rule rows", () => {
	it("shows a stored rule with its offset in minutes", () => {
		expect(ruleRowsOf([rule])).toEqual([
			{
				id: "r1",
				enabled: true,
				kind: "before-start",
				triggerConfig: {},
				minutes: 15,
				action: "core/lock-agenda",
				config: {},
			},
		]);
	});

	it("shows zero minutes for a rule without an offset", () => {
		const [row] = ruleRowsOf([{ ...rule, trigger: { kind: "after-publish" } }]);
		expect(row!.minutes).toBe(0);
		expect(row!.kind).toBe("after-publish");
	});

	it("leaves out what does not parse, and an empty list when nothing is stored", () => {
		expect(ruleRowsOf([{ nonsense: true }, rule])).toHaveLength(1);
		expect(ruleRowsOf("not a list")).toEqual([]);
	});
});
