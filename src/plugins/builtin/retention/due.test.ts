import { describe, expect, it } from "vitest";
import { daysFor, referencedPeople } from "./due.ts";
import type { Policy } from "./types.ts";

const policies: Policy[] = [
	{ typeId: "", status: "", days: 100 },
	{ typeId: "long", status: "", days: 900 },
	{ typeId: "short", status: "", days: 10 },
	{ typeId: "kept", status: "", days: null },
	{ typeId: "only", status: "draft", days: 5 },
];

describe("the people other data names", () => {
	it("are collected from every page, also as whom they stand for now", async () => {
		const pages = [
			{ refs: [{ owners: { person: ["P-1", "P-2"] } }], cursor: "next" },
			{ refs: [{ owners: {} }, { owners: { person: ["P-3"] } }] },
		];
		const asked: unknown[] = [];
		const found = await referencedPeople({
			datasets: {
				all: () => [
					{ key: "x:y/z", owners: ["person"] },
					// What a log mentions does not count, and the registry itself does not either.
					{ key: "builtin:mail/deliveries", owners: ["person"] },
					{ key: "builtin:people/people", owners: ["person"] },
					{ key: "x:y/other", owners: ["protocol"] },
				],
				list: async (_key: string, query: unknown) => {
					asked.push(query);
					return pages[asked.length - 1];
				},
			} as never,
			personOf: async (id) => (id === "P-2" ? "P-9" : id),
		});
		expect(found).toEqual(new Set(["P-1", "P-2", "P-9", "P-3"]));
		expect(asked).toEqual([{ limit: 200 }, { limit: 200, cursor: "next" }]);
	});
});

describe("the age that applies to a record", () => {
	it.each([
		[[], 100],
		[["other"], 100],
		[["short"], 10],
		[["kept"], undefined],
		// Of several types, the one that keeps the record longest decides.
		[["short", "long"], 900],
		[["short", "other"], 100],
		[["short", "kept"], undefined],
	])("of the types %j is %s", (typeIds, days) => {
		expect(daysFor(policies, typeIds, "")).toBe(days);
	});

	it("needs a rule for the status", () => {
		expect(daysFor(policies, ["only"], "draft")).toBe(5);
		expect(daysFor(policies, ["short"], "draft")).toBeUndefined();
		expect(daysFor(policies, [], "published")).toBeUndefined();
	});
});
