/**
 * `ctx.rateLimit` for one plugin: the core limiter's counters, under a key the host prefixes with the
 * plugin's id, so two plugins cannot share a counter by naming the same key.
 */
import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";
import {
	rateLimit,
	type RateLimitDecision,
	type RateLimitRule,
} from "#lib/server/ratelimit/index.ts";

export function pluginRateLimit(
	id: PluginId,
	count: (rule: RateLimitRule) => Promise<RateLimitDecision> = rateLimit,
): ServerContext["rateLimit"] {
	return {
		consume: async (rule) => {
			const decision = await count({
				key: `plugin:${id}:${rule.key}`,
				limit: rule.limit,
				windowSeconds: rule.windowSeconds,
			});
			return {
				allowed: decision.allowed,
				count: decision.count,
				limit: decision.limit,
				remaining: decision.remaining,
				retryAfterSeconds: decision.retryAfterSeconds,
			};
		},
	};
}
