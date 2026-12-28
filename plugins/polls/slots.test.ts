import { expect, it } from "vitest";
import { slotText } from "./slots.ts";

it("names the second day only when a date ends on another day", () => {
	const text = (start: string, end?: string) =>
		slotText(
			{ id: "o1", start, ...(end === undefined ? {} : { end }) },
			{ locale: "en" },
		);
	expect(text("2027-04-05T18:00")).toMatch(/April 5, 2027/);
	expect(text("2027-04-05T18:00", "2027-04-05T20:00")).not.toMatch(
		/April 5.*April/,
	);
	expect(text("2027-04-05T20:00", "2027-04-06T01:00")).toMatch(
		/April 5, 2027.*April 6, 2027/,
	);
});
