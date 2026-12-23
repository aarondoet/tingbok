import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	attendanceAt,
	countAt,
	headcount,
	liveTime,
	neededFor,
	quorumOfSetting,
	quorumState,
	votersAt,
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

const proxy = (personId: string, kind: PresentEntry["kind"] = "member") => ({
	personId,
	displayName: personId,
	kind,
});

describe("votersAt and countAt", () => {
	const weights: Record<string, number> = { "P-1": 3, "P-4": 10 };
	const groupWeight = (personId: string) => weights[personId] ?? 1;

	it("counts members once with the group weight, and guests apart", () => {
		const entries = [
			entry("P-1", "member"),
			entry("P-1", "member", { from: "20:00" }),
			entry("P-2", "member"),
			entry("G-1", "guest"),
		];
		expect(countAt(entries, groupWeight)).toEqual({
			members: 2,
			weight: 4,
			represented: 0,
			guests: 1,
		});
		expect(votersAt(entries, groupWeight).map((v) => v.personId)).toEqual([
			"P-1",
			"P-2",
		]);
	});

	it("lets the first entry that gives a weight win over the group, present or not", () => {
		const entries = [
			entry("P-1", "member", { from: "18:00", until: "19:00", weight: 7 }),
			entry("P-1", "member", { from: "20:00", weight: 9 }),
			entry("P-2", "member", { weight: 2 }),
		];
		expect(countAt(entries, groupWeight, "20:30")).toMatchObject({
			members: 2,
			weight: 9,
		});
	});

	it("counts a proxy while its holder is present, for a member who is absent and not yet represented", () => {
		const entries = [
			entry("P-1", "member", {
				until: "20:00",
				proxyFor: [
					proxy("P-4"),
					proxy("P-5"),
					proxy("P-2"),
					proxy("C-1", "contact"),
				],
			}),
			entry("P-2", "member"),
			entry("G-1", "guest", { proxyFor: [proxy("P-4"), proxy("P-6")] }),
		];
		const voters = votersAt(entries, groupWeight, "19:00");
		expect(voters).toEqual([
			{
				personId: "P-1",
				member: true,
				heads: 3,
				weight: 3 + 10 + 1,
				represented: ["P-4", "P-5"],
			},
			{ personId: "P-2", member: true, heads: 1, weight: 1, represented: [] },
			{
				personId: "G-1",
				member: false,
				heads: 1,
				weight: 1,
				represented: ["P-6"],
			},
		]);
		expect(countAt(entries, groupWeight, "19:00")).toEqual({
			members: 5,
			weight: 16,
			represented: 3,
			guests: 1,
		});
		// After the holder left, the guest takes over P-4.
		expect(votersAt(entries, groupWeight, "20:00")).toEqual([
			{ personId: "P-2", member: true, heads: 1, weight: 1, represented: [] },
			{
				personId: "G-1",
				member: false,
				heads: 2,
				weight: 11,
				represented: ["P-4", "P-6"],
			},
		]);
	});

	it("leaves out a guest without proxies", () => {
		expect(votersAt([entry("G-1", "guest")], groupWeight)).toEqual([]);
	});
});

describe("quorumOfSetting", () => {
	it("needs a least number or a whole fraction", () => {
		expect(quorumOfSetting(undefined)).toBeUndefined();
		expect(quorumOfSetting({})).toBeUndefined();
		expect(quorumOfSetting({ num: 1, weighted: true })).toBeUndefined();
		expect(quorumOfSetting({ num: 3, den: 2 })).toBeUndefined();
		expect(quorumOfSetting({ min: 5, num: 1, weighted: true })).toEqual({
			min: 5,
		});
		expect(
			quorumOfSetting({ num: 1, den: 2, strict: true, weighted: true }),
		).toEqual({ fraction: { num: 1, den: 2, strict: true }, weighted: true });
		expect(quorumOfSetting({ num: 1, den: 3, strict: false })).toEqual({
			fraction: { num: 1, den: 3 },
		});
	});
});

describe("neededFor", () => {
	it("gives the least part that reaches the fraction, or exceeds it when strict", () => {
		expect(neededFor({ num: 1, den: 2 }, 10)).toBe(5);
		expect(neededFor({ num: 1, den: 2, strict: true }, 10)).toBe(6);
		expect(neededFor({ num: 1, den: 2, strict: true }, 9)).toBe(5);
		expect(neededFor({ num: 1, den: 3 }, 10)).toBe(4);
		expect(neededFor({ num: 2, den: 3 }, 9)).toBe(6);
		expect(neededFor({ num: 0, den: 1 }, 9)).toBe(0);
	});
});

describe("quorumState", () => {
	const count = { members: 6, weight: 400 };

	it("checks the least number of heads", () => {
		expect(quorumState({ min: 6 }, count, {})).toEqual({
			status: "met",
			heads: 6,
		});
		expect(quorumState({ min: 7 }, count, {})).toEqual({
			status: "not-met",
			heads: 7,
		});
	});

	it("takes the larger need of the least number and a fraction of heads", () => {
		const fraction = { num: 1, den: 2, strict: true };
		expect(quorumState({ min: 3, fraction }, count, { members: 10 })).toEqual({
			status: "met",
			heads: 6,
		});
		expect(quorumState({ min: 7, fraction }, count, { members: 10 })).toEqual({
			status: "not-met",
			heads: 7,
		});
	});

	it("checks a weighted fraction against the weight and the least number against heads", () => {
		const quorum = {
			min: 5,
			fraction: { num: 1, den: 2, strict: true },
			weighted: true,
		};
		expect(quorumState(quorum, count, { weight: 1000 })).toEqual({
			status: "not-met",
			heads: 5,
			weight: 501,
		});
		expect(quorumState(quorum, count, { weight: 799 })).toEqual({
			status: "met",
			heads: 5,
			weight: 400,
		});
	});

	it("does not know a fraction without its whole", () => {
		const fraction = { num: 1, den: 2 };
		expect(quorumState({ fraction }, count, {})).toEqual({
			status: "unknown",
		});
		expect(quorumState({ fraction }, count, { members: 0 })).toEqual({
			status: "unknown",
		});
		expect(
			quorumState({ fraction, weighted: true }, count, { members: 10 }),
		).toEqual({ status: "unknown" });
	});
});

describe("liveTime", () => {
	const date = Temporal.PlainDate.from("2027-03-28");

	it("gives the wall-clock time in the zone on the meeting's day, across the change to summer time", () => {
		// 00:30 UTC is 01:30 in Berlin (winter time); 01:30 UTC is 03:30 (summer time from 02:00).
		expect(
			liveTime(
				date,
				Temporal.Instant.from("2027-03-28T00:30:00Z"),
				"Europe/Berlin",
			),
		).toBe("01:30");
		expect(
			liveTime(
				date,
				Temporal.Instant.from("2027-03-28T01:30:00Z"),
				"Europe/Berlin",
			),
		).toBe("03:30");
	});

	it("gives nothing on another day in the zone", () => {
		expect(
			liveTime(
				date,
				Temporal.Instant.from("2027-03-27T22:59:00Z"),
				"Europe/Berlin",
			),
		).toBeUndefined();
		expect(
			liveTime(date, Temporal.Instant.from("2027-03-28T23:00:00Z"), "UTC"),
		).toBe("23:00");
	});
});
