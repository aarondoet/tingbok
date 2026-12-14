import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { ruleActionViews } from "./actions-view.ts";

useLocale("en");

describe("ruleActionViews", () => {
	it("offers only the core actions while no plugin runs", () => {
		expect(ruleActionViews([])).toEqual([
			{ id: "core/lock-agenda", fields: [], texts: {} },
		]);
	});

	it("adds the actions of the running plugins, with their fields and their texts", () => {
		const views = ruleActionViews(["builtin:mail"]);
		expect(views.map((view) => view.id)).toEqual([
			"core/lock-agenda",
			"builtin:mail/send-invitation",
			"builtin:mail/send-agenda-lock-notice",
		]);
		const invitation = views[1]!;
		expect(invitation).toMatchObject({
			plugin: "builtin:mail",
			label: "Invitation",
		});
		expect(invitation.fields.map((field) => field.key)).toEqual([
			"recipients",
			"templates",
		]);
		expect(Object.values(invitation.texts)).toContain("Invitation");
	});
});
