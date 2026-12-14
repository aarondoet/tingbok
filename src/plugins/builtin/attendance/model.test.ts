import { describe, expect, it } from "vitest";
import {
	attendanceAt,
	headcount,
	type PresentEntry,
	personIdOf,
	presentAt,
	withGuest,
	withGuestId,
	withPresence,
	withTimes,
	wasPresent,
} from "./model.ts";

const entry = (
	personId: string,
	kind: PresentEntry["kind"],
	times: Partial<PresentEntry> = {},
): PresentEntry => ({ personId, displayName: personId, kind, ...times });

describe("presentAt", () => {
	it("counts an entry from its arrival up to, not including, its departure", () => {
		const late = entry("P-1", "member", { from: "18:30", until: "20:00" });
		expect(presentAt(late, "18:29")).toBe(false);
		expect(presentAt(late, "18:30")).toBe(true);
		expect(presentAt(late, "19:59")).toBe(true);
		expect(presentAt(late, "20:00")).toBe(false);
	});

	it("treats a missing start as the start and a missing end as the end", () => {
		expect(presentAt(entry("P-1", "member", { until: "19:00" }), "00:00")).toBe(
			true,
		);
		expect(presentAt(entry("P-1", "member", { from: "19:00" }), "23:59")).toBe(
			true,
		);
	});

	it("counts every entry without a time", () => {
		expect(presentAt(entry("P-1", "member", { from: "23:00" }))).toBe(true);
	});
});

describe("attendanceAt", () => {
	const list = [
		entry("P-1", "member"),
		entry("P-2", "guest", { from: "18:30" }),
		entry("P-3", "contact", { until: "18:00" }),
	];

	it("lists the entries present at the time, and all of them without one", () => {
		expect(attendanceAt(list).map((e) => e.personId)).toEqual([
			"P-1",
			"P-2",
			"P-3",
		]);
		expect(attendanceAt(list, "17:00").map((e) => e.personId)).toEqual([
			"P-1",
			"P-3",
		]);
		expect(attendanceAt(list, "19:00").map((e) => e.personId)).toEqual([
			"P-1",
			"P-2",
		]);
	});
});

describe("headcount", () => {
	it("counts members apart from guests and contacts, and each person once", () => {
		const list = [
			entry("P-1", "member"),
			entry("P-1", "member", { from: "19:00" }),
			entry("P-2", "guest"),
			entry("P-3", "contact"),
			entry("P-4", "member", { until: "18:00" }),
		];
		expect(headcount(list)).toEqual({ members: 2, guests: 2, total: 4 });
		expect(headcount(list, "18:30")).toEqual({
			members: 1,
			guests: 2,
			total: 3,
		});
	});

	it("counts nobody for an empty list", () => {
		expect(headcount([])).toEqual({ members: 0, guests: 0, total: 0 });
	});
});

describe("wasPresent", () => {
	const list = [entry("P-1", "member", { from: "18:30" })];

	it("answers for the person at the time, and for anyone without one", () => {
		expect(wasPresent(list, "P-1")).toBe(true);
		expect(wasPresent(list, "P-1", "18:00")).toBe(false);
		expect(wasPresent(list, "P-1", "19:00")).toBe(true);
		expect(wasPresent(list, "P-9")).toBe(false);
	});
});

describe("ticking a person in the attendees list", () => {
	it("adds a person entry when present, creating the list when there is none", () => {
		expect(withPresence(undefined, "P-3", true)).toEqual([{ person: "P-3" }]);
		expect(withPresence(["anna"], "P-3", true)).toEqual([
			"anna",
			{ person: "P-3" },
		]);
	});

	it("keeps the list as it is when the person is already there or already absent", () => {
		const list = [{ person: "P-3" }];
		expect(withPresence(list, "P-3", true)).toBe(list);
		const others = ["anna", { guest: "Max" }, null];
		expect(withPresence(others, "P-3", false)).toBe(others);
		expect(withPresence(undefined, "P-3", false)).toBeUndefined();
	});

	it("drops every person entry with the id when absent, and keeps the rest", () => {
		const list = [
			"anna",
			{ person: "P-3", role: "chair" },
			{ guest: "Max" },
			{ person: "P-4" },
			{ person: "P-3", from: "19:00" },
		];
		expect(withPresence(list, "P-3", false)).toEqual([
			"anna",
			{ guest: "Max" },
			{ person: "P-4" },
		]);
	});

	it("treats a value that is not a list as an empty one", () => {
		expect(withPresence("anna", "P-3", true)).toEqual([{ person: "P-3" }]);
		expect(withPresence("anna", "P-3", false)).toBe("anna");
	});
});

describe("the people of an attendees list", () => {
	it("names a person entry by its person and a guest entry by its id", () => {
		expect(personIdOf({ person: "P-3" })).toBe("P-3");
		expect(personIdOf({ guest: "Max", id: "P-7" })).toBe("P-7");
		expect(personIdOf({ guest: "Max" })).toBeUndefined();
		expect(personIdOf("anna")).toBeUndefined();
		expect(personIdOf(null)).toBeUndefined();
	});

	it("ticks a guest that is listed by its id, without a second entry", () => {
		const list = [{ guest: "Max", id: "P-7" }];
		expect(withPresence(list, "P-7", true)).toBe(list);
		expect(withPresence(list, "P-7", false)).toEqual([]);
	});

	it("sets and clears the times of a listed person, and leaves the others alone", () => {
		const list = [
			{ person: "P-3", role: "chair", from: "18:00", until: "20:00" },
			{ guest: "Max", id: "P-7" },
		];
		expect(withTimes(list, "P-3", { from: "18:30", until: null })).toEqual([
			{ person: "P-3", role: "chair", from: "18:30" },
			{ guest: "Max", id: "P-7" },
		]);
		expect(withTimes(list, "P-7", { until: "19:00" })).toEqual([
			{ person: "P-3", role: "chair", from: "18:00", until: "20:00" },
			{ guest: "Max", id: "P-7", until: "19:00" },
		]);
	});

	it("leaves the list as it is when the person is not listed or no time is given", () => {
		const list = [{ person: "P-3" }];
		expect(withTimes(list, "P-9", { from: "18:00" })).toEqual(list);
		expect(withTimes(list, "P-3", {})).toEqual([{ person: "P-3" }]);
		expect(withTimes("anna", "P-3", { from: "18:00" })).toBe("anna");
	});

	it("adds a guest with its name and its person id", () => {
		expect(withGuest(undefined, "Max", "P-7")).toEqual([
			{ guest: "Max", id: "P-7" },
		]);
		expect(withGuest(["anna"], "Max", "P-7")).toEqual([
			"anna",
			{ guest: "Max", id: "P-7" },
		]);
	});
});

describe("completing a guest's id", () => {
	it("gives the id to the last guest of that name without one, the one just added", () => {
		const list = [
			{ guest: "Max", id: "P-1" },
			{ guest: "Max" },
			{ guest: "Max" },
		];
		expect(withGuestId(list, "Max", "P-9")).toEqual([
			{ guest: "Max", id: "P-1" },
			{ guest: "Max" },
			{ guest: "Max", id: "P-9" },
		]);
	});

	it("leaves the list as it is when no such guest waits for an id", () => {
		const list = [{ guest: "Max", id: "P-1" }];
		expect(withGuestId(list, "Max", "P-9")).toBe(list);
		expect(withGuestId("anna", "Max", "P-9")).toBe("anna");
	});

	it("adds a guest without an id when none is given yet", () => {
		expect(withGuest(undefined, "Max")).toEqual([{ guest: "Max" }]);
	});
});
