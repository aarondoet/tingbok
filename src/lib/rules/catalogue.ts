/*
 * What a rule can wait for and what it can run: core's triggers and actions, and those the bundled plugins declare
 * (`ruleTriggers` and `ruleActions` in their manifests), each with the Valibot schema of its config. The editor and
 * the server read the same catalogue. The handlers of actions live on the server (`#lib/server/rules/actions.ts` for
 * core actions, the plugin's `rule.action` hook for plugin actions); a plugin reports its triggers through
 * `ctx.rules.fire`. A rule runs only while the plugins of its trigger and its action run.
 */
import type {
	I18nKey,
	PluginId,
	RuleActionDef,
	RuleTriggerDef,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { manifests } from "virtual:plugins/manifests";
import { TRIGGER_KINDS } from "./values.ts";

export const CORE_ACTION_IDS = ["core/lock-agenda"] as const;
export type CoreActionId = (typeof CORE_ACTION_IDS)[number];

/**
 * The entry of a trigger or an action: the schema of its config, and for a plugin's its plugin and its label. Core's
 * take no config, so any key is refused.
 */
export type RulePartEntry = {
	config: v.GenericSchema;
	/** The plugin that declares it; absent for core's. */
	owner?: PluginId;
	/** Its name for the editor (a plugin's message); absent for core's, which the editor names. */
	label?: I18nKey;
	/** The plugin's actions that preview and test an action (see `RuleActionDef`). */
	preview?: string;
	test?: string;
};

const CORE_ACTIONS: Record<CoreActionId, RulePartEntry> = {
	"core/lock-agenda": { config: v.strictObject({}) },
};

/**
 * The triggers or the actions the given plugins declare, by id, each with its owner. The first declaration of an id
 * wins; the manifest check already keeps each plugin to its own namespace.
 */
export function pluginRuleParts(
	part: "ruleTriggers" | "ruleActions",
	plugins: readonly {
		id: string;
		manifest: {
			ruleTriggers?: readonly RuleTriggerDef[];
			ruleActions?: readonly RuleActionDef[];
		};
	}[],
): Record<string, RulePartEntry> {
	const parts: Record<string, RulePartEntry> = {};
	for (const plugin of plugins) {
		for (const { id, ...declared } of plugin.manifest[part] ?? []) {
			if (Object.hasOwn(parts, id)) continue;
			parts[id] = { ...declared, owner: plugin.id as PluginId };
		}
	}
	return parts;
}

const ACTIONS: Record<string, RulePartEntry> = {
	...CORE_ACTIONS,
	...pluginRuleParts("ruleActions", manifests),
};

const TRIGGERS: Record<string, RulePartEntry> = {
	...Object.fromEntries(
		TRIGGER_KINDS.map((kind) => [kind, { config: v.strictObject({}) }]),
	),
	...pluginRuleParts("ruleTriggers", manifests),
};

/** Every action id the catalogue knows: the core actions first, then the plugin actions in build order. */
export const RULE_ACTION_IDS: readonly string[] = Object.keys(ACTIONS);

/** Every trigger id the catalogue knows, in the same order. */
export const RULE_TRIGGER_IDS: readonly string[] = Object.keys(TRIGGERS);

/** The entry of an action id, or `undefined` for an id the catalogue does not know (own properties only). */
export function ruleAction(id: string): RulePartEntry | undefined {
	return Object.hasOwn(ACTIONS, id) ? ACTIONS[id] : undefined;
}

/** The entry of a trigger id, or `undefined`, as above. */
export function ruleTrigger(id: string): RulePartEntry | undefined {
	return Object.hasOwn(TRIGGERS, id) ? TRIGGERS[id] : undefined;
}

export function isRuleActionId(id: string): boolean {
	return ruleAction(id) !== undefined;
}

export function isCoreActionId(id: string): id is CoreActionId {
	return (CORE_ACTION_IDS as readonly string[]).includes(id);
}
