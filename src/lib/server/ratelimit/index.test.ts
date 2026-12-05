import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";

const consume = vi.hoisted(() => ({
	consumeRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("./limiter.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("./limiter.ts")>()),
	consumeRateLimit: consume.consumeRateLimit,
}));
const database = { marker: "database" };
vi.mock("../db/index.ts", () => ({ db: () => database }));

const { rateLimit } = await import("./index.ts");

describe("rateLimit", () => {
	it("counts the rule on this instance's database with the system clock", async () => {
		const rule = { key: "api:test", limit: 2, windowSeconds: 60 };
		await expect(rateLimit(rule)).resolves.toEqual({ allowed: true });
		const [passedRule, deps] = consume.consumeRateLimit.mock.calls.at(
			-1,
		) as unknown as [
			typeof rule,
			{ database: unknown; clock: () => Temporal.Instant },
		];
		expect(passedRule).toBe(rule);
		expect(deps.database).toBe(database);
		const before = Temporal.Now.instant();
		const now = deps.clock();
		expect(Temporal.Instant.compare(now, before)).toBeGreaterThanOrEqual(0);
	});
});
