import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { listFiltersOf } from "./filters.ts";

const TYPE = "00000000-0000-4000-8000-0000000000c1";

describe("the list's query parameters", () => {
	it("reads every filter that is well formed", () => {
		const filters = listFiltersOf(
			new URLSearchParams(
				`type=${TYPE}&status=draft&from=2026-01-01&to=2026-12-31&page=3`,
			),
		);
		expect(filters).toEqual({
			typeId: TYPE,
			status: "draft",
			from: Temporal.PlainDate.from("2026-01-01"),
			to: Temporal.PlainDate.from("2026-12-31"),
			page: 3,
		});
	});

	it("ignores values that do not read, so a stale link still lists", () => {
		const filters = listFiltersOf(
			new URLSearchParams(
				"type=not-a-uuid&status=archived&from=2026-02-31&to=soon&page=0",
			),
		);
		expect(filters).toEqual({
			typeId: undefined,
			status: undefined,
			from: undefined,
			to: undefined,
			page: 1,
		});
	});

	it("starts on page 1 with no parameters, and ignores a page that is not a number", () => {
		expect(listFiltersOf(new URLSearchParams()).page).toBe(1);
		expect(listFiltersOf(new URLSearchParams("page=two")).page).toBe(1);
		expect(
			listFiltersOf(new URLSearchParams("from=2026-1-1")).from,
		).toBeUndefined();
		expect(
			listFiltersOf(new URLSearchParams("from=2026-13-01")).from,
		).toBeUndefined();
	});
});
