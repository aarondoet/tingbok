/*
 * What the app and the testkit share of `ctx.rules.fire`: which trigger a plugin may report, and which of the
 * rules that wait for it an occasion starts.
 */
import * as v from "valibot";
import type { PluginManifest, RuleTriggerDef } from "../plugin/manifest.ts";
import type { RuleFiring } from "../plugin/rules.ts";

/** The longest key of an occasion. */
const KEY_MAX = 200;

/** The declaration of the trigger a plugin reports; throws for one it does not declare and for an unusable key. */
export function triggerOf(
	manifest: PluginManifest,
	{ trigger, key }: RuleFiring,
): RuleTriggerDef {
	const declared = manifest.ruleTriggers?.find(({ id }) => id === trigger);
	if (declared === undefined) {
		throw new Error(`${manifest.id} declares no rule trigger "${trigger}"`);
	}
	if (key.length < 1 || key.length > KEY_MAX) {
		throw new Error(
			`The key of an occasion of ${trigger} must have 1 to ${KEY_MAX} characters`,
		);
	}
	return declared;
}

/** The given rules of a trigger that an occasion starts. A rule whose config the trigger does not take never does. */
export async function rulesStartedBy<Rule extends { config?: unknown }>(
	trigger: Pick<RuleTriggerDef, "config">,
	{ matches }: Pick<RuleFiring, "matches">,
	rules: readonly Rule[],
): Promise<Rule[]> {
	const started: Rule[] = [];
	for (const rule of rules) {
		const config = v.safeParse(trigger.config, rule.config ?? {});
		if (!config.success) continue;
		if (
			matches === undefined ||
			(await matches(config.output as Record<string, unknown>))
		) {
			started.push(rule);
		}
	}
	return started;
}
