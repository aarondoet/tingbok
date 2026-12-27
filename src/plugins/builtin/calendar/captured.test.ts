import { describe, expect, it } from "vitest";
import { capturedLines } from "./captured.ts";

describe("the captured list of a calendar block", () => {
	it("is the list items of the body, without their marker", () => {
		expect(
			capturedLines(
				"Upcoming\n\n- 2027-03-02 Offsite (Office)\n- 2027-03-09 Fair\n",
			),
		).toEqual(["2027-03-02 Offsite (Office)", "2027-03-09 Fair"]);
	});

	it("is empty before the first capture", () => {
		expect(capturedLines("")).toEqual([]);
	});
});
