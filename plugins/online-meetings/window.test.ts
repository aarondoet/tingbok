import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import { stateOf, windowOf } from "./window.ts";

const BERLIN = "Europe/Berlin";
const at = (text: string) => Temporal.PlainDateTime.from(text);
const on = (text: string) => Temporal.PlainDate.from(text);
const texts = ({ opens, closes }: ReturnType<typeof windowOf>) => [
	opens.toString(),
	closes.toString(),
];

describe("the time a meeting can be joined", () => {
	it("starts the given minutes before the start, and ends 24 hours after it", () => {
		const window = windowOf(at("2026-12-24T18:00"), {
			openMinutes: 15,
			timeZone: BERLIN,
		});
		expect(texts(window)).toEqual([
			"2026-12-24T16:45:00Z",
			"2026-12-25T17:00:00Z",
		]);
	});

	it("is the whole day for a meeting without a time, whatever the minutes say", () => {
		const window = windowOf(on("2026-12-24"), {
			openMinutes: 15,
			timeZone: BERLIN,
		});
		expect(texts(window)).toEqual([
			"2026-12-23T23:00:00Z",
			"2026-12-24T23:00:00Z",
		]);
	});

	it("follows the clock on the wall through a change to and from summer time", () => {
		const options = { openMinutes: 60, timeZone: BERLIN };
		// 29 March 2026: 02:00 becomes 03:00, so an hour before 03:30 is 01:30.
		expect(texts(windowOf(at("2026-03-29T03:30"), options))[0]).toBe(
			"2026-03-29T00:30:00Z",
		);
		expect(texts(windowOf(on("2026-03-29"), options))).toEqual([
			"2026-03-28T23:00:00Z",
			"2026-03-29T22:00:00Z",
		]);
		// 25 October 2026: 03:00 becomes 02:00, so the day has 25 hours.
		expect(texts(windowOf(at("2026-10-25T03:30"), options))[0]).toBe(
			"2026-10-25T01:30:00Z",
		);
		expect(texts(windowOf(on("2026-10-25"), options))).toEqual([
			"2026-10-24T22:00:00Z",
			"2026-10-25T23:00:00Z",
		]);
	});
});

describe("the state of a room", () => {
	const window = {
		opens: Temporal.Instant.from("2026-12-24T16:45:00Z"),
		closes: Temporal.Instant.from("2026-12-25T17:00:00Z"),
	};
	const state = (
		now: string,
		status: Parameters<typeof stateOf>[1] = "planned",
	) => stateOf(window, status, Temporal.Instant.from(now));

	it("is open from the first moment of the window and no longer at its last", () => {
		expect(state("2026-12-24T16:44:59Z")).toBe("early");
		expect(state("2026-12-24T16:45:00Z")).toBe("open");
		expect(state("2026-12-25T16:59:59Z")).toBe("open");
		expect(state("2026-12-25T17:00:00Z")).toBe("ended");
	});

	it("ends when the minutes become a draft, also before the start", () => {
		expect(state("2026-12-24T17:00:00Z", "in-progress")).toBe("open");
		for (const status of ["draft", "publishing", "published"] as const) {
			expect(state("2026-12-24T17:00:00Z", status)).toBe("ended");
			expect(state("2026-12-24T10:00:00Z", status)).toBe("ended");
		}
	});
});
