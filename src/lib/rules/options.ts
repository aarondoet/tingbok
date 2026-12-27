/*
 * The triggers and the actions a rule can choose, as options of the rule editor. Core's get their names here; a
 * plugin's come with one, in the language of the request.
 */
import { m } from "#lib/i18n/generated/messages.js";
import type {
	PluginRulePartView,
	RulePartView,
} from "#lib/server/rules/parts-view.ts";
import type { CoreActionId } from "./catalogue.ts";
import type { TriggerKind } from "./values.ts";

export type RuleOption = {
	value: string;
	label: string;
	/** A plugin's trigger or action, with its settings. */
	part?: PluginRulePartView;
	/** No plugin of this build declares it. */
	unknown?: boolean;
};

const CORE_NAMES: Record<TriggerKind | CoreActionId, () => string> = {
	"before-start": m.meeting_type_rule_trigger_before_start,
	"after-start": m.meeting_type_rule_trigger_after_start,
	"after-publish": m.meeting_type_rule_trigger_after_publish,
	"on-create": m.meeting_type_rule_trigger_on_create,
	"after-lock": m.meeting_type_rule_trigger_after_lock,
	"core/lock-agenda": m.meeting_type_rule_action_core_lock_agenda,
};

const inactive = (name: string) => m.meeting_type_rule_part_inactive({ name });

export function ruleOptions(views: readonly RulePartView[]): RuleOption[] {
	return views.map((view): RuleOption => {
		const value = view.id;
		if (view.plugin === undefined) {
			return { value, label: CORE_NAMES[value as keyof typeof CORE_NAMES]() };
		}
		if (view.plugin === null) {
			return { value, label: inactive(value), unknown: true };
		}
		const label = view.inactive ? inactive(view.label) : view.label;
		return { value, label, part: view };
	});
}
