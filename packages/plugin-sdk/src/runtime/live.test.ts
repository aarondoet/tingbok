import { describe, expect, it } from "vitest";
import { LIVE_KEY_LIMIT, liveKey } from "./live.ts";

const TOPIC = "acme:polls/poll";

describe("the key of a live topic", () => {
	it("is the same whatever the order of the params, and leaves out what is not set", () => {
		expect(liveKey(TOPIC, { b: 1, a: "x", c: undefined })).toBe(
			liveKey(TOPIC, { a: "x", b: 1 }),
		);
	});

	it("tells topics, names, values and their types apart", () => {
		const keys = [
			liveKey(TOPIC, {}),
			liveKey("acme:polls/other", {}),
			liveKey(TOPIC, { a: "1" }),
			liveKey(TOPIC, { a: 1 }),
			liveKey(TOPIC, { b: 1 }),
			liveKey(TOPIC, { a: true }),
		];
		expect(new Set(keys).size).toBe(keys.length);
	});

	it.each([
		["nothing", null],
		["a text", "poll"],
		["a list", ["poll"]],
		["a nested value", { poll: { id: 1 } }],
		["an empty value", { poll: null }],
		["a long value", { poll: "x".repeat(LIVE_KEY_LIMIT) }],
	])("refuses %s", (_case, params) => {
		expect(liveKey(TOPIC, params)).toBeUndefined();
	});
});
