import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import type { PluginManifest } from "@tingbok/plugin-sdk";
import type { Occasion, RunnableRule } from "../server/rules/engine.ts";
import { pluginRules } from "./rules.ts";

const TRIGGER = "example:quorum/reached";
const manifest = {
	id: "example:quorum",
	ruleTriggers: [
		{ id: TRIGGER, config: v.object({ least: v.optional(v.number(), 1) }) },
	],
} as unknown as PluginManifest;
const rule = (id: string, config?: Record<string, unknown>) =>
	({ id, trigger: { kind: TRIGGER, config } }) as RunnableRule;

describe("ctx.rules", () => {
	it("records an occasion for the rules whose config it matches", async () => {
		const record = vi.fn<(occasion: Occasion) => Promise<void>>(async () => {});
		await pluginRules(manifest, record).fire({
			trigger: TRIGGER,
			protocolId: "p",
			key: "k",
			matches: ({ least }) => (least as number) <= 3,
		});
		const occasion = record.mock.calls[0]![0];
		expect(occasion).toMatchObject({
			trigger: TRIGGER,
			protocolId: "p",
			key: "k",
		});
		const rules = [rule("any"), rule("five", { least: 5 })];
		expect(await occasion.choose(rules)).toEqual([rules[0]]);
	});

	it("refuses a trigger the plugin does not declare", async () => {
		const record = vi.fn();
		await expect(
			pluginRules(manifest, record).fire({
				trigger: "builtin:mail/sent",
				protocolId: "p",
				key: "k",
			}),
		).rejects.toThrow("declares no rule trigger");
		expect(record).not.toHaveBeenCalled();
	});
});
