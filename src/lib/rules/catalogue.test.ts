import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	isCoreActionId,
	pluginRuleParts,
	RULE_TRIGGER_IDS,
	ruleAction,
	ruleTrigger,
} from "./catalogue.ts";
import { TRIGGER_KINDS } from "./values.ts";

const config = v.object({ subject: v.optional(v.string()) });
const other = v.object({ note: v.optional(v.string()) });

describe.each(["ruleTriggers", "ruleActions"] as const)(
	"pluginRuleParts for %s",
	(part) => {
		it("names each one's owner and keeps its label and config", () => {
			const parts = pluginRuleParts(part, [
				{
					id: "builtin:mail",
					manifest: {
						[part]: [
							{ id: "builtin:mail/send", label: "mail_send" as never, config },
						],
					},
				},
			]);
			expect(parts).toEqual({
				"builtin:mail/send": {
					owner: "builtin:mail",
					label: "mail_send",
					config,
				},
			});
		});

		it("lets the first plugin that declares an id keep it, and reads a plugin without any as none", () => {
			const parts = pluginRuleParts(part, [
				{
					id: "first",
					manifest: {
						[part]: [{ id: "shared/act", label: "one" as never, config }],
					},
				},
				{ id: "silent", manifest: {} },
				{
					id: "second",
					manifest: {
						[part]: [
							{ id: "shared/act", label: "two" as never, config: other },
						],
					},
				},
			]);
			expect(parts["shared/act"]!.owner).toBe("first");
			expect(parts["shared/act"]!.config).toBe(config);
		});
	},
);

describe("the catalogue", () => {
	it("knows core's parts without an owner, and never reads inherited keys", () => {
		expect(ruleAction("constructor")).toBeUndefined();
		expect(ruleTrigger("constructor")).toBeUndefined();
		expect(ruleAction("core/lock-agenda")!.owner).toBeUndefined();
		expect(isCoreActionId("core/lock-agenda")).toBe(true);
		expect(isCoreActionId("builtin:mail/send")).toBe(false);
	});

	it("lists core's triggers first, and gives them no config", () => {
		expect(RULE_TRIGGER_IDS.slice(0, TRIGGER_KINDS.length)).toEqual([
			...TRIGGER_KINDS,
		]);
		const { config: none, owner } = ruleTrigger("on-create")!;
		expect(owner).toBeUndefined();
		expect(v.is(none, {})).toBe(true);
		expect(v.is(none, { extra: 1 })).toBe(false);
	});
});
