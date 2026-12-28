import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	messageText,
	plain,
	sayAssigned,
	sayDecided,
	sayRule,
	TITLE_MAX,
	titleOf,
} from "./text.ts";

describe("the title of a motion or a todo", () => {
	it("is the first line that says something", () => {
		expect(titleOf("\n  Buy ten chairs \nfor the hall")).toBe("Buy ten chairs");
		expect(titleOf("")).toBeUndefined();
		expect(titleOf(" \n ")).toBeUndefined();
	});

	it("names no people", () => {
		expect(titleOf("Ask @anna, @ben-2 and max@example.org for offers")).toBe(
			"Ask … … and … for offers",
		);
		// Nothing would be left to quote.
		expect(titleOf("@anna")).toBeUndefined();
		expect(titleOf("@everyone!")).toBeUndefined();
	});

	it("is cut when it is long", () => {
		const title = titleOf("x".repeat(TITLE_MAX + 1))!;
		expect(title).toHaveLength(TITLE_MAX);
		expect(title.endsWith("x…")).toBe(true);
		expect(titleOf("x".repeat(TITLE_MAX))).not.toContain("…");
	});

	it("calls nobody and links nowhere", () => {
		expect(plain("<!channel> <https://evil.example|here> R&D")).toBe(
			"‹!channel› ‹https://evil.example|here› R&D",
		);
		expect(titleOf("<!here> Vote")).toBe("‹!here› Vote");
	});
});

describe("a message", () => {
	const url = "https://t.example.org/protocols/bd-1";
	const day = {
		type: "Board <1>",
		date: Temporal.PlainDate.from("2027-01-05"),
		url,
	};
	const evening = {
		type: "Vorstand",
		date: Temporal.PlainDateTime.from("2027-01-05T18:30"),
		url,
	};

	it("says what happened in the language of the channel, with a link", () => {
		const accepted = sayDecided({
			id: "M-12",
			text: "Buy ten chairs",
			status: "accepted",
		});
		expect(messageText(day, "en", accepted)).toBe(
			`Board ‹1›, January 5, 2027: Motion M-12 “Buy ten chairs” was accepted.\n${url}`,
		);
		expect(messageText(evening, "de", accepted)).toBe(
			`Vorstand, 5. Januar 2027 um 18:30: Antrag M-12 „Buy ten chairs“ wurde angenommen.\n${url}`,
		);
	});

	it("gives the number alone when there is no title", () => {
		expect(
			messageText(
				day,
				"en",
				sayDecided({ id: "M-1", text: "", status: "declined" }),
			),
		).toContain(": Motion M-1 was declined.");
		expect(
			messageText(day, "en", sayAssigned({ id: "T-7", text: "@anna" })),
		).toContain(": Todo T-7 has been assigned.");
	});

	it("carries the text of a rule, or a standard reminder", () => {
		const reminder = `Reminder: Board ‹1›, January 5, 2027\n${url}`;
		expect(messageText(day, "en", sayRule(undefined))).toBe(reminder);
		expect(messageText(day, "en", sayRule(""))).toBe(reminder);
		expect(messageText(day, "en", sayRule("The agenda is <fixed>."))).toBe(
			`Board ‹1›, January 5, 2027: The agenda is ‹fixed›.\n${url}`,
		);
	});
});
