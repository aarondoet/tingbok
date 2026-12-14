/*
 * The actions a rule can run: the core actions, with the Valibot schema of each one's config. The
 * editor and the server read the same catalogue; the handlers live on the server (`#lib/server/rules/actions.ts`).
 * Plugins add their actions here as they register them.
 */
import * as v from "valibot";

export const CORE_ACTION_IDS = ["core/lock-agenda"] as const;
export type CoreActionId = (typeof CORE_ACTION_IDS)[number];

/** An action's entry: the schema of its config. `core/lock-agenda` takes none, so any key is refused. */
export type RuleActionEntry = { config: v.GenericSchema };

export const RULE_ACTIONS: Record<CoreActionId, RuleActionEntry> = {
	"core/lock-agenda": { config: v.strictObject({}) },
};

export function isRuleActionId(id: string): id is CoreActionId {
	return Object.hasOwn(RULE_ACTIONS, id);
}
