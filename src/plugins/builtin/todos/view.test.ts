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
			viewOf(
				{ occurrences: [], appearances: [place("a", 0)], changes: [] },
				() => ({ read: true, internal: true }),
			),
		).toBeUndefined();
	});
});

describe("a change made outside of the protocols", () => {
	const occurrence = (
		protocolId: string,
		startsAt: string,
		access = "public",
	) => ({
		...place(protocolId, 0, startsAt),
		access,
		values: { status: "open" as const },
	});
	const change = (protocolId: string, access = "public") => ({
		protocolId,
		access,
		at: "2026-05-01T10:00:00.000Z",
		values: { status: "resolved" as const },
	});
	/** The status a reader sees, who may read the named protocols, and the internal parts of `internal`. */
	const seen = (
		occurrences: ReturnType<typeof occurrence>[],
		made: ReturnType<typeof change>,
		{ read, internal = [] }: { read: string[]; internal?: string[] },
	) => {
		const view = viewOf(
			{ occurrences, appearances: [], changes: [made] },
			(id) => ({ read: read.includes(id), internal: internal.includes(id) }),
		);
		expect(view?.changes.length).toBe(view?.state.status === "open" ? 0 : 1);
		return view?.state.status;
	};
	const early = occurrence("a", "2026-03-02");
	const late = occurrence("b", "2026-04-02");

	it("is seen by those who may read the protocol it followed", () => {
		expect(seen([early, late], change("b"), { read: ["a", "b"] })).toBe(
			"resolved",
		);
		expect(seen([early, late], change("b"), { read: ["a"] })).toBe("open");
	});

	it("stays internal when the todo is continued in public", () => {
		const occurrences = [occurrence("a", "2026-03-02", "internal"), late];
		const made = change("a", "internal");
		expect(seen(occurrences, made, { read: ["a", "b"] })).toBe("open");
		expect(seen(occurrences, made, { read: ["a", "b"], internal: ["a"] })).toBe(
			"resolved",
		);
	});

	it("becomes internal with its part of the protocol", () => {
		const occurrences = [occurrence("a", "2026-03-02", "internal"), late];
		expect(seen(occurrences, change("a"), { read: ["a", "b"] })).toBe("open");
	});

	it("belongs to the latest occurrence once its protocol is gone", () => {
		const read = ["a", "b"];
		expect(seen([early, late], change("gone"), { read })).toBe("resolved");
		expect(seen([early, late], change("gone"), { read: ["a"] })).toBe("open");
		expect(seen([early, late], change("gone", "internal"), { read })).toBe(
			"open",
		);
	});
});
