import { Temporal } from "@tingbok/plugin-sdk/time";
import { expect, it } from "vitest";
import { meetingLine } from "./meeting.ts";

const today = Temporal.PlainDate.from("2026-06-15");
const line = (data: Record<string, unknown>, body = "", locale = "en") =>
	meetingLine({ data, body }, { today, locale });

it("writes a meeting that is over as a line, in the language of who imports", () => {
	expect(line({ date: "2026-06-14" })).toBe("Next meeting: June 14, 2026");
	expect(line({ date: "2026-02-02 18:30", title: "Budget" }, "", "de")).toMatch(
		/^Nächste Sitzung: 2\. Februar 2026 um 18:30, Budget$/,
	);
});

it("keeps all the block says, as text that means nothing else", () => {
	expect(
		line(
			{
				date: "2026-02-02",
				title: "Budget *2027*",
				location: "Room\n[1]",
				url: "https://meet.example.org/a",
				agenda: ["Opening", "@anna reports"],
			},
			"\nBring the **figures**.\n",
		),
	).toBe(
		[
			"Next meeting: February 2, 2026, Budget \\*2027\\*, Room \\[1\\], <https://meet.example.org/a>",
			"",
			"- Opening",
			"- \\@anna reports",
			"",
			"Bring the **figures**.",
		].join("\n"),
	);
});

it("leaves a meeting still to come, and one without a date, as they are", () => {
	expect(line({ date: "2026-06-15" })).toBeUndefined();
	expect(line({ date: "2027-01-01 10:00" })).toBeUndefined();
	expect(line({ title: "Some day" })).toBeUndefined();
});
