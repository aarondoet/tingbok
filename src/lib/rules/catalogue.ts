/*
 * The actions a rule can run: the core actions and the actions the bundled plugins declare (`ruleActions` in
 * their manifests), each with the Valibot schema of its config. The editor and the server read the same
 * catalogue; the handlers live on the server (`#lib/server/rules/actions.ts` for core actions, the plugin's
 * `rule.action` hook for plugin actions). A plugin action runs only while its plugin runs.
 */
import * as v from "valibot";
import { manifests } from "virtual:plugins/manifests";

export const CORE_ACTION_IDS = ["core/lock-agenda"] as const;
export type CoreActionId = (typeof CORE_ACTION_IDS)[number];

/**
 * An action's entry: the schema of its config, and for a plugin action its plugin and its label. `core/lock-agenda`
 * takes no config, so any key is refused.
 */
export type RuleActionEntry = {
	config: v.GenericSchema;
	/** The plugin that declares the action; absent for a core action. */
	owner?: string;
	/** The action's name for the editor (a plugin's message); absent for a core action, which the editor names. */
	label?: () => string;
};

const CORE_ACTIONS: Record<CoreActionId, RuleActionEntry> = {
	"core/lock-agenda": { config: v.strictObject({}) },
};

/** Every bundled plugin's declared rule actions, by id (the first declaration of an id wins; the manifest check refuses duplicates). */
const PLUGIN_ACTIONS: Record<string, RuleActionEntry> = {};
for (const entry of manifests) {
	for (const action of entry.manifest.ruleActions ?? []) {
		if (Object.hasOwn(PLUGIN_ACTIONS, action.id)) continue;
		PLUGIN_ACTIONS[action.id] = {
			config: action.config,
			owner: entry.id,
			label: action.label,
		};
	}
}

const ACTIONS: Record<string, RuleActionEntry> = {
	...CORE_ACTIONS,
	...PLUGIN_ACTIONS,
};

/** Every action id the catalogue knows: the core actions first, then the plugin actions in build order. */
export const RULE_ACTION_IDS = Object.keys(ACTIONS) as [string, ...string[]];

/** The entry of an action id, or `undefined` for an id the catalogue does not know (own properties only). */
export function ruleAction(id: string): RuleActionEntry | undefined {
	return Object.hasOwn(ACTIONS, id) ? ACTIONS[id] : undefined;
}

export function isRuleActionId(id: string): boolean {
	return ruleAction(id) !== undefined;
}

export function isCoreActionId(id: string): id is CoreActionId {
	return (CORE_ACTION_IDS as readonly string[]).includes(id);
}
