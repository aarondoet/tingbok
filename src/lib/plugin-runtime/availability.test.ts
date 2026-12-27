import { beforeEach, describe, expect, it, vi } from "vitest";

const registered = vi.hoisted(() => ({
	predicates: [] as { key: string; predicate: (actor: unknown) => unknown }[],
}));
vi.mock("./instance.ts", () => ({
	registrations: { availabilityPredicates: () => registered.predicates },
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock("../server/log.ts", () => ({ logger: { warn } }));

import { acting } from "./acting.ts";
import { availabilityAnswers } from "./availability.ts";

const actor = { kind: "user", id: "u1", groups: new Set(["staff"]) } as const;

beforeEach(() => {
	registered.predicates = [];
	warn.mockClear();
});

describe("availabilityAnswers", () => {
	it("answers nothing when no plugin declares a predicate", async () => {
		expect(await availabilityAnswers(actor)).toEqual({});
	});

	it("asks each predicate for the actor and as the actor, and only a true answer is available", async () => {
		const ask = vi.fn((asked: unknown) => acting.current() === asked);
		registered.predicates = [
			{ key: "builtin:printer/jobs", predicate: ask },
			{ key: "builtin:one/yes-async", predicate: async () => true },
			{ key: "builtin:one/truthy", predicate: () => "yes" },
			{ key: "builtin:one/no", predicate: () => false },
		];
		expect(await availabilityAnswers(actor)).toEqual({
			"builtin:printer/jobs": true,
			"builtin:one/yes-async": true,
			"builtin:one/truthy": false,
			"builtin:one/no": false,
		});
		expect(ask).toHaveBeenCalledWith(actor);
		expect(warn).not.toHaveBeenCalled();
	});

	it("counts a predicate that throws or rejects as unavailable, and logs its key only", async () => {
		registered.predicates = [
			{
				key: "builtin:one/throws",
				predicate: () => {
					throw new Error("secret detail");
				},
			},
			{
				key: "builtin:one/rejects",
				predicate: async () => {
					throw new Error("secret detail");
				},
			},
		];
		expect(await availabilityAnswers(actor)).toEqual({
			"builtin:one/throws": false,
			"builtin:one/rejects": false,
		});
		expect(warn).toHaveBeenCalledWith(
			{ key: "builtin:one/throws" },
			expect.stringContaining("counts as unavailable"),
		);
		expect(JSON.stringify(warn.mock.calls)).not.toContain("secret detail");
	});
});
