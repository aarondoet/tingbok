/*
 * What the rule editor offers for when a rule runs and what it does, as the browser receives it: core's triggers and
 * actions, and those of the plugins that run on this instance. A plugin's carries its config's field tree and the
 * text of its label and field titles (resolved here, so the browser gets strings, never message functions). One
 * that a stored rule uses although its plugin does not run is offered as inactive, so the rule keeps it.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	CORE_SOURCE,
	type Field,
	settingsFields,
} from "@tingbok/plugin-sdk/runtime";
import { textInSources } from "#lib/i18n/runtime.ts";
import { textsOf } from "#lib/plugin-runtime/admin-settings.ts";
import { bundled, pluginMessageOf } from "#lib/plugin-runtime/bundled.ts";
import {
	RULE_ACTION_IDS,
	RULE_TRIGGER_IDS,
	ruleAction,
	ruleTrigger,
	type RulePartEntry,
} from "#lib/rules/catalogue.ts";

/** One of core's: the editor names it, and it takes no config. */
export type CoreRulePartView = { id: string; plugin?: undefined };

/** A plugin's trigger or action: its name in the request's language, and the fields of its config. */
export type PluginRulePartView = {
	id: string;
	/** The plugin that declares it. */
	plugin: PluginId;
	label: string;
	fields: Field[];
	/** The text of every title and description key the fields and the label use. */
	texts: Record<string, string>;
	/** Its plugin does not run, so the rules that use it wait. */
	inactive: boolean;
	/** The names of the plugin's actions that preview and test it. */
	preview?: string;
	test?: string;
};

/** One that a stored rule names and no plugin of this build declares: the rule can only be changed or removed. */
export type UnknownRulePartView = { id: string; plugin: null };

/** One trigger or action the editor offers. */
export type RulePartView =
	CoreRulePartView | PluginRulePartView | UnknownRulePartView;

function viewsOf(
	ids: readonly string[],
	entryOf: (id: string) => RulePartEntry | undefined,
	running: readonly string[],
	stored: readonly string[],
): RulePartView[] {
	const unknown = new Set(stored.filter((id) => entryOf(id) === undefined));
	const known = ids.flatMap((id): RulePartView[] => {
		// The ids come from the catalogue, so each has an entry.
		const entry = entryOf(id)!;
		const owner = entry.owner;
		if (owner === undefined) return [{ id }];
		const inactive = !running.includes(owner);
		if (inactive && !stored.includes(id)) return [];
		// A plugin's has an owner that is bundled, and a label that is one of the owner's own messages: the
		// manifest check requires the label, and the message compiler checks that its key exists.
		const { sourceId } = bundled.find((plugin) => plugin.id === owner)!;
		const label = entry.label!;
		const fields = settingsFields(entry.config);
		const labelText = textInSources(pluginMessageOf(owner, label.key)!, [
			sourceId,
			CORE_SOURCE,
		]);
		const texts = {
			...textsOf(owner, sourceId, fields),
			[label.key]: labelText,
		};
		return [
			{
				id,
				plugin: owner,
				label: labelText,
				fields,
				texts,
				inactive,
				preview: entry.preview,
				test: entry.test,
			},
		];
	});
	return [...known, ...[...unknown].map((id) => ({ id, plugin: null }))];
}

/** The actions the editor offers while the given plugins run, for rules that use the `stored` ones. */
export const ruleActionViews = (
	running: readonly string[],
	stored: readonly string[] = [],
): RulePartView[] => viewsOf(RULE_ACTION_IDS, ruleAction, running, stored);

/** The triggers the editor offers, in the same way. */
export const ruleTriggerViews = (
	running: readonly string[],
	stored: readonly string[] = [],
): RulePartView[] => viewsOf(RULE_TRIGGER_IDS, ruleTrigger, running, stored);
