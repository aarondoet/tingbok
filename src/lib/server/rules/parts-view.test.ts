import { describe, expect, it } from "vitest";
import { TRIGGER_KINDS } from "#lib/rules/values.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import {
	type PluginRulePartView,
	ruleActionViews,
	ruleTriggerViews,
} from "./parts-view.ts";

useLocale("en");

const INVITATION = "builtin:mail/send-invitation";

describe("ruleActionViews", () => {
	it("offers only the core actions while no plugin runs", () => {
		expect(ruleActionViews([])).toEqual([{ id: "core/lock-agenda" }]);
	});

	it("adds the actions of the running plugins, with their fields and their texts", () => {
		const views = ruleActionViews(["builtin:mail"]);
		expect(views.map((view) => view.id)).toEqual([
			"core/lock-agenda",
			INVITATION,
			"builtin:mail/send-agenda-lock-notice",
		]);
		const invitation = views[1] as PluginRulePartView;
		expect(invitation).toMatchObject({
			plugin: "builtin:mail",
			label: "Invitation",
			inactive: false,
			preview: "previewRule",
			test: "testRule",
		});
		expect(invitation.fields.map((field) => field.key)).toEqual([
			"recipients",
			"templates",
		]);
		expect(Object.values(invitation.texts)).toContain("Invitation");
	});

	it("offers an action of a plugin that is off as inactive, to the rules that have it", () => {
		const views = ruleActionViews([], [INVITATION, "core/lock-agenda"]);
		expect(views).toHaveLength(2);
		expect(views[1]).toMatchObject({
			id: INVITATION,
			label: "Invitation",
			inactive: true,
		});
	});

	it("names an action that no plugin of the build declares once", () => {
		const gone = "gone:plugin/act";
		expect(ruleActionViews([], [gone, gone])).toEqual([
			{ id: "core/lock-agenda" },
			{ id: gone, plugin: null },
		]);
	});
});

describe("ruleTriggerViews", () => {
	it("offers core's triggers, and names a stored one that no plugin declares", () => {
		const core = TRIGGER_KINDS.map((id) => ({ id }));
		expect(ruleTriggerViews([])).toEqual(core);
		expect(ruleTriggerViews([], ["on-create", "gone:plugin/seen"])).toEqual([
			...core,
			{ id: "gone:plugin/seen", plugin: null },
		]);
	});
});
