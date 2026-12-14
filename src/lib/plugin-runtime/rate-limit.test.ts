import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import type {
	RateLimitDecision,
	RateLimitRule,
} from "#lib/server/ratelimit/index.ts";
import { pluginRateLimit } from "./rate-limit.ts";

const id = "builtin:mail" as PluginId;

describe("the plugin rate limit", () => {
	it("counts under a key the plugin's id prefixes, and passes the decision on", async () => {
		const count = vi.fn<(rule: RateLimitRule) => Promise<RateLimitDecision>>(
			async () => ({
				allowed: false,
				count: 4,
				limit: 3,
				remaining: 0,
				resetAt: Temporal.Instant.from("2026-01-05T09:01:00Z"),
				retryAfterSeconds: 42,
			}),
		);
		const decision = await pluginRateLimit(id, count).consume({
			key: "send",
			limit: 3,
			windowSeconds: 60,
		});
		expect(count).toHaveBeenCalledWith({
			key: "plugin:builtin:mail:send",
			limit: 3,
			windowSeconds: 60,
		});
		expect(decision).toEqual({
			allowed: false,
			count: 4,
			limit: 3,
			remaining: 0,
			retryAfterSeconds: 42,
		});
	});

	it("keeps the same key apart for two plugins", async () => {
		const count = vi.fn<(rule: RateLimitRule) => Promise<RateLimitDecision>>(
			async () => ({
				allowed: true,
				count: 1,
				limit: 1,
				remaining: 0,
				resetAt: Temporal.Instant.from("2026-01-05T09:01:00Z"),
				retryAfterSeconds: 60,
			}),
		);
		await pluginRateLimit("builtin:a" as PluginId, count).consume({
			key: "x",
			limit: 1,
			windowSeconds: 60,
		});
		await pluginRateLimit("builtin:b" as PluginId, count).consume({
			key: "x",
			limit: 1,
			windowSeconds: 60,
		});
		expect(count.mock.calls.map(([rule]) => rule.key)).toEqual([
			"plugin:builtin:a:x",
			"plugin:builtin:b:x",
		]);
	});
});
