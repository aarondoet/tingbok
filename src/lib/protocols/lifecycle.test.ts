import { describe, expect, it } from "vitest";
import {
	actionsFor,
	canTransition,
	changedSinceCompile,
	TRANSITIONS,
} from "./lifecycle.ts";

describe("canTransition", () => {
	it("allows exactly the listed transitions", () => {
		const statuses = Object.keys(TRANSITIONS);
		const allowed = statuses.flatMap((from) =>
			statuses
				.filter((to) => canTransition(from, to))
				.map((to) => `${from} → ${to}`),
		);
		expect(allowed).toEqual([
			"planned → in-progress",
			"in-progress → draft",
			"draft → in-progress",
			"draft → publishing",
			"publishing → draft",
			"publishing → published",
			"published → draft",
		]);
	});

	it("rejects an unknown status", () => {
		expect(canTransition("gone", "draft")).toBe(false);
	});
});

describe("actionsFor", () => {
	it("offers the header actions of each status", () => {
		expect(actionsFor("planned")).toEqual(["start"]);
		expect(actionsFor("in-progress")).toEqual(["compile"]);
		expect(actionsFor("draft")).toEqual(["compile", "reopen"]);
		expect(actionsFor("publishing")).toEqual([]);
		expect(actionsFor("published")).toEqual([]);
	});
});

describe("changedSinceCompile", () => {
	it("is true until a compile has covered the newest update", () => {
		expect(changedSinceCompile(null, 0)).toBe(true);
		expect(changedSinceCompile(4, 5)).toBe(true);
		expect(changedSinceCompile(5, 5)).toBe(false);
	});
});
