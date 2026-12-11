import { describe, expect, it } from "vitest";
import { BACKOFF, backoffDelay } from "./backoff.ts";

describe("backoffDelay", () => {
	it("doubles the cap from the initial delay up to the maximum", () => {
		expect(BACKOFF).toEqual({ initialMs: 500, maxMs: 30_000 });
		expect(backoffDelay(0, 0.999)).toBe(499);
		expect(backoffDelay(1, 0.999)).toBe(999);
		expect(backoffDelay(2, 0.5)).toBe(1000);
		expect(backoffDelay(5, 0.999)).toBe(15_984);
		expect(backoffDelay(6, 0.999)).toBe(29_970);
		expect(backoffDelay(20, 0.999)).toBe(29_970);
	});

	it("is zero at the bottom of the jitter range", () => {
		expect(backoffDelay(3, 0)).toBe(0);
	});
});
