/*
 * `ctx.rules` for one plugin: it reports an occasion of a trigger its manifest declares, and the rules engine
 * starts the rules of the protocol's meeting type that wait for it.
 */
import type { PluginManifest, Rules } from "@tingbok/plugin-sdk";
import { rulesStartedBy, triggerOf } from "@tingbok/plugin-sdk/runtime";
import { type Occasion } from "../server/rules/engine.ts";

export function pluginRules(
	manifest: PluginManifest,
	record: (occasion: Occasion) => Promise<void>,
): Rules {
	return {
		async fire(firing) {
			const trigger = triggerOf(manifest, firing);
			await record({
				trigger: trigger.id,
				protocolId: firing.protocolId,
				key: firing.key,
				choose: async (rules) => {
					const waiting = rules.map((rule) => ({
						rule,
						config: rule.trigger.config,
					}));
					const started = await rulesStartedBy(trigger, firing, waiting);
					return started.map(({ rule }) => rule);
				},
			});
		},
	};
}
