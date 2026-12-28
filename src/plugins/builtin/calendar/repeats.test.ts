import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { repeatText } from "./repeats.ts";

// The texts of every plugin, as outside a request.
beforeAll(() =>
	setContextProvider(() => ({
		sources: Array.from({ length: 200 }, (_, id) => id),
		epoch: 0,
	})),
);
afterAll(() => setContextProvider(() => undefined));

// A Monday.
const START = Temporal.PlainDate.from("2027-01-04");
const text = (rule: string, locale = "en") =>
	repeatText(rule, START, { locale });

describe("repeatText", () => {
	it.each([
		["FREQ=DAILY", "Every day"],
		["FREQ=DAILY;INTERVAL=3", "Every 3 days"],
		["FREQ=DAILY;BYDAY=MO,TU", "Every week on Monday and Tuesday"],
		["FREQ=DAILY;INTERVAL=2;BYDAY=MO", "On the dates of a rule of its own"],
		["FREQ=WEEKLY", "Every week on Monday"],
		[
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH",
			"Every 2 weeks on Tuesday and Thursday",
		],
		["FREQ=MONTHLY", "Every month on day 4"],
		["FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO", "Every 2 months on the first Monday"],
		[
			"FREQ=MONTHLY;BYDAY=2TU,-1FR",
			"Every month on the second Tuesday and the last Friday",
		],
		["FREQ=MONTHLY;BYDAY=3WE", "Every month on the third Wednesday"],
		["FREQ=MONTHLY;BYDAY=4SA", "Every month on the fourth Saturday"],
		["FREQ=MONTHLY;BYDAY=5SU", "Every month on the fifth Sunday"],
		["FREQ=MONTHLY;BYDAY=-2MO", "On the dates of a rule of its own"],
		[
			"FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1",
			"On the dates of a rule of its own",
		],
		["FREQ=YEARLY", "Every year on January 4"],
		["FREQ=YEARLY;INTERVAL=4", "Every 4 years on January 4"],
		["FREQ=DAILY;COUNT=5", "Every day, 5 times"],
		["FREQ=DAILY;UNTIL=20270301", "Every day, until Mar 1, 2027"],
	])("says %s as “%s”", (rule, expected) => {
		expect(text(rule)).toBe(expected);
	});

	it("speaks the language asked for", () => {
		expect(text("FREQ=WEEKLY;INTERVAL=2", "de")).toBe(
			"Alle 2 Wochen am Montag",
		);
	});
});
