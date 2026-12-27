/*
 * The rules editor's rows: a stored rule as the form shows it. Client-safe, shared by the load function and the
 * editor component.
 */
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";
import { StoredRule } from "./values.ts";

/** One rule as a form row: its offset is shown in whole minutes. */
export type RuleRowData = {
	id: string;
	enabled: boolean;
	/** One of core's triggers or the id of a plugin's. */
	kind: string;
	/** The config of a plugin's trigger as stored; the editor shows the trigger's own fields for it. */
	triggerConfig: Record<string, unknown>;
	minutes: number;
	action: string;
	/** The action's config as stored; the editor shows the action's own fields for it. */
	config: Record<string, unknown>;
};

/**
 * The rows of a stored rule list. A stored rule that does not parse is left out of the form (it is not run either),
 * so the editor never offers a rule the server would not accept.
 */
export function ruleRowsOf(raw: unknown): RuleRowData[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((item): RuleRowData[] => {
		const parsed = v.safeParse(StoredRule, item);
		if (!parsed.success) return [];
		const rule = parsed.output;
		const offset = rule.trigger.offset;
		return [
			{
				id: rule.id,
				enabled: rule.enabled,
				kind: rule.trigger.kind,
				triggerConfig: rule.trigger.config ?? {},
				minutes:
					offset === undefined
						? 0
						: Temporal.Duration.from(offset).total({ unit: "minutes" }),
				action: rule.action.id,
				config: rule.action.config,
			},
		];
	});
}
