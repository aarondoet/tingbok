/*
 * The rule actions the editor offers, as the browser receives them: the core actions, and the plugin actions of the
 * plugins that run on this instance. A plugin action carries its config's field tree and the text of its label and
 * field titles (resolved here, so the browser gets strings, never message functions).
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
import { RULE_ACTION_IDS, ruleAction } from "#lib/rules/catalogue.ts";

/** A core action: the editor names it, and it takes no config. */
export type CoreRuleActionView = {
	id: string;
	plugin?: undefined;
	label?: undefined;
	fields: Field[];
	texts: Record<string, string>;
};

/** A plugin action of a running plugin: its name in the request's language, and the fields of its config. */
export type PluginRuleActionView = {
	id: string;
	/** The plugin that declares the action. */
	plugin: PluginId;
	label: string;
	fields: Field[];
	/** The text of every title and description key the fields and the label use. */
	texts: Record<string, string>;
};

/** One action the editor offers. */
export type RuleActionView = CoreRuleActionView | PluginRuleActionView;

/** The actions the editor offers: core actions always, and the plugin actions of the running plugins. */
export function ruleActionViews(running: readonly string[]): RuleActionView[] {
	return RULE_ACTION_IDS.flatMap((id): RuleActionView[] => {
		// The ids come from the catalogue, so each has an entry.
		const entry = ruleAction(id)!;
		const owner = entry.owner;
		if (owner === undefined) return [{ id, fields: [], texts: {} }];
		if (!running.includes(owner)) return [];
		// A plugin action has an owner that is bundled, and a label that is one of the owner's own messages: the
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
		return [{ id, plugin: owner, label: labelText, fields, texts }];
	});
}
