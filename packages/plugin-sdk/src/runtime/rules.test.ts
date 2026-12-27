import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import type { PluginId, PluginManifest } from "../index.ts";
import { rulesStartedBy, triggerOf } from "./rules.ts";

const BUDGET = "myorg:budget" as PluginId;
const manifest = {
	id: BUDGET,
	ruleTriggers: [
		{
			id: "myorg:budget/exceeded",
			label: (() => "Exceeded") as never,
			config: v.object({ percent: v.optional(v.number(), 100) }),
		},
	],
} as unknown as PluginManifest;
const firing = { trigger: "myorg:budget/exceeded", protocolId: "p", key: "k" };

describe("triggerOf", () => {
	it("finds the trigger the plugin declares", () => {
		expect(triggerOf(manifest, firing)).toBe(manifest.ruleTriggers![0]);
	});

	it("refuses a trigger the plugin does not declare", () => {
		expect(() =>
			triggerOf(manifest, { ...firing, trigger: "other:plugin/done" }),
		).toThrow('myorg:budget declares no rule trigger "other:plugin/done"');
		expect(() => triggerOf({ id: BUDGET } as PluginManifest, firing)).toThrow(
			"declares no rule trigger",
		);
	});

	it.each(["", "x".repeat(201)])("refuses a key of the wrong length", (key) => {
		expect(() => triggerOf(manifest, { ...firing, key })).toThrow(
			"1 to 200 characters",
		);
	});
});

describe("rulesStartedBy", () => {
	const trigger = manifest.ruleTriggers![0]!;
	const rule = (id: string, config?: unknown) => ({ id, config });

	it("starts every rule whose config the trigger takes when nothing is asked", async () => {
		const rules = [rule("a"), rule("b", { percent: "many" }), rule("c", {})];
		expect(await rulesStartedBy(trigger, {}, rules)).toEqual([
			rules[0],
			rules[2],
		]);
	});

	it("asks for each rule with its config, defaults filled in", async () => {
		const matches = vi.fn(
			async (config: Record<string, unknown>) =>
				(config["percent"] as number) > 90,
		);
		const rules = [rule("a"), rule("b", { percent: 80 })];
		expect(await rulesStartedBy(trigger, { matches }, rules)).toEqual([
			rules[0],
		]);
		expect(matches.mock.calls).toEqual([[{ percent: 100 }], [{ percent: 80 }]]);
	});
});
