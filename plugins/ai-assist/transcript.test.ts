import { describe, expect, it } from "vitest";
import { clock, passagesOf } from "./transcript.ts";

const sentence = (length: number) => `${"x".repeat(length - 1)}.`;

describe("the passages of a part", () => {
	const whole = { number: 0, seconds: 1200 };

	it("put segments together until enough is said, and end with a sentence", () => {
		const segments = [
			{ start: 0, text: ` ${sentence(200)}` },
			{ start: 12.4, text: "and so" },
			{ start: 14, text: sentence(50) },
			{ start: 20.6, text: "The  next\none." },
			{ start: 25, text: "  " },
		];
		expect(passagesOf({ text: "", segments }, whole)).toEqual([
			{ at: 0, text: `${sentence(200)} and so ${sentence(50)}` },
			{ at: 21, text: "The next one." },
		]);
	});

	it("end also when nobody ends a sentence", () => {
		const segments = Array.from({ length: 8 }, (_unused, index) => ({
			start: index,
			text: "y".repeat(150),
		}));
		expect(
			passagesOf({ text: "", segments }, whole).map(({ at }) => at),
		).toEqual([0, 4]);
	});

	it("get estimated times when the service knows none, counted from the start of the recording", () => {
		const text = `${sentence(250)} ${sentence(250)} “Really?” 3.5 percent`;
		const passages = passagesOf(
			{ text, segments: [] },
			{ number: 1, seconds: 1200 },
		);
		expect(passages.map(({ text }) => text)).toEqual([
			sentence(250),
			sentence(250),
			"“Really?” 3.5 percent",
		]);
		expect(passages[0]!.at).toBe(600);
		expect(passages[1]!.at).toBeGreaterThan(830);
		expect(passages[2]!.at).toBeLessThanOrEqual(1200);
	});

	it("stay within the last part, which is shorter", () => {
		const segments = [{ start: 500, text: "Late." }];
		expect(
			passagesOf({ text: "", segments }, { number: 1, seconds: 660 }),
		).toEqual([{ at: 660, text: "Late." }]);
	});

	it("are none for silence", () => {
		expect(passagesOf({ text: " " }, whole)).toEqual([]);
	});
});

it("writes a time as people read it", () => {
	expect([0, 65, 3725].map(clock)).toEqual(["0:00:00", "0:01:05", "1:02:05"]);
});
