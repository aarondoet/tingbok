import { expect, it } from "vitest";
import type { PluginRulePartView } from "#lib/server/rules/parts-view.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { ruleOptions } from "./options.ts";

useLocale("en");

it("names core's parts, a plugin's by its own label, and those that do not run as inactive", () => {
	const running: PluginRulePartView = {
		id: "example:quorum/reached",
		plugin: "example:quorum",
		label: "Quorum reached",
		fields: [],
		texts: {},
		inactive: false,
	};
	const off = { ...running, id: "example:quorum/lost", inactive: true };
	expect(
		ruleOptions([
			{ id: "on-create" },
			{ id: "core/lock-agenda" },
			running,
			off,
			{ id: "gone:plugin/seen", plugin: null },
		]),
	).toEqual([
		{ value: "on-create", label: "When created" },
		{ value: "core/lock-agenda", label: "Lock the agenda" },
		{ value: running.id, label: "Quorum reached", part: running },
		{ value: off.id, label: "Quorum reached (inactive)", part: off },
		{
			value: "gone:plugin/seen",
			label: "gone:plugin/seen (inactive)",
			unknown: true,
		},
	]);
});
