import { describe, expect, it } from "vitest";
import { comparePlaces, viewOf } from "./view.ts";

const place = (
	protocolId: string,
	position: number,
	startsAt = "2026-03-02",
) => ({
	protocolId,
	position,
	startsAt,
	access: "public",
});

describe("the order of places", () => {
	it("goes by start, then protocol, then position", () => {
		const places = [
			place("b", 1),
			place("b", 0),
			place("a", 3),
			place("z", 0, "2026-01-01"),
		];
		expect(
			places.sort(comparePlaces).map((p) => `${p.protocolId}${p.position}`),
		).toEqual(["z0", "a3", "b0", "b1"]);
		expect(comparePlaces(place("a", 1), place("a", 1))).toBe(0);
	});
});

describe("a todo without any occurrence", () => {
	it("is seen by nobody", () => {
		expect(
			viewOf([], [place("a", 0)], () => ({ read: true, internal: true })),
		).toBeUndefined();
	});
});
