import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { isCoreActionId, pluginRuleActions, ruleAction } from "./catalogue.ts";

const config = v.object({ subject: v.optional(v.string()) });
const other = v.object({ note: v.optional(v.string()) });

describe("pluginRuleActions", () => {
	it("names each action's owner and keeps its label and config", () => {
		const actions = pluginRuleActions([
			{
				id: "builtin:mail",
				manifest: {
					ruleActions: [
						{ id: "builtin:mail/send", label: "mail_send" as never, config },
					],
				},
			},
		]);
		expect(Object.keys(actions)).toEqual(["builtin:mail/send"]);
		expect(actions["builtin:mail/send"]!.owner).toBe("builtin:mail");
		expect(actions["builtin:mail/send"]!.label).toBe("mail_send");
		expect(actions["builtin:mail/send"]!.config).toBe(config);
	});

	it("lets the first plugin that declares an id keep it, and reads a plugin without actions as none", () => {
		const actions = pluginRuleActions([
			{
				id: "first",
				manifest: {
					ruleActions: [{ id: "shared/act", label: "one" as never, config }],
				},
			},
			{ id: "silent", manifest: {} },
			{
				id: "second",
				manifest: {
					ruleActions: [
						{ id: "shared/act", label: "two" as never, config: other },
					],
				},
			},
		]);
		expect(actions["shared/act"]!.owner).toBe("first");
		expect(actions["shared/act"]!.config).toBe(config);
	});

	it("knows no action for an id that no plugin declares, and never reads inherited keys", () => {
		const actions = pluginRuleActions([]);
		expect(Object.keys(actions)).toEqual([]);
		expect(ruleAction("constructor")).toBeUndefined();
		expect(ruleAction("core/lock-agenda")!.owner).toBeUndefined();
		expect(isCoreActionId("core/lock-agenda")).toBe(true);
		expect(isCoreActionId("builtin:mail/send")).toBe(false);
	});
});
