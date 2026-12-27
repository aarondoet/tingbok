import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	freeSlug,
	frontMatterOf,
	plannedMarkdown,
	slugBase,
	startingMarkdown,
} from "./new.ts";

const DATE = Temporal.PlainDate.from("2026-12-24");

describe("slugs", () => {
	it("is the lower-cased short name and the date", () => {
		expect(slugBase("Board", DATE)).toBe("board-2026-12-24");
	});

	it("takes the base when it is free and counts from 2 when it is not", () => {
		expect(freeSlug("board-2026-12-24", new Set())).toBe("board-2026-12-24");
		const taken = new Set(["board-2026-12-24", "board-2026-12-24-2"]);
		expect(freeSlug("board-2026-12-24", taken)).toBe("board-2026-12-24-3");
		expect(freeSlug("board-2026-12-24", new Set(["board-2026-12-24"]))).toBe(
			"board-2026-12-24-2",
		);
	});
});

describe("front matter", () => {
	it("holds only the date when the type has no start time", () => {
		expect(frontMatterOf(DATE, {})).toBe("---\ndate: 2026-12-24\n---");
	});

	it("adds the start time and the end on the same day", () => {
		const front = frontMatterOf(DATE, {
			defaultStartTime: Temporal.PlainTime.from("19:00"),
			defaultDuration: Temporal.Duration.from({ minutes: 90 }),
		});
		expect(front).toBe("---\ndate: 2026-12-24 19:00\nend: 20:30\n---");
	});

	it("writes a full end when the meeting runs past midnight", () => {
		const front = frontMatterOf(DATE, {
			defaultStartTime: Temporal.PlainTime.from("23:30"),
			defaultDuration: Temporal.Duration.from({ hours: 2 }),
		});
		expect(front).toBe(
			"---\ndate: 2026-12-24 23:30\nend: 2026-12-25 01:30\n---",
		);
	});

	it("has no end without a duration", () => {
		const front = frontMatterOf(DATE, {
			defaultStartTime: Temporal.PlainTime.from("19:00"),
		});
		expect(front).toBe("---\ndate: 2026-12-24 19:00\n---");
	});
});

describe("starting Markdown", () => {
	it("has the front matter, the agenda before, a free area and the agenda after", () => {
		const text = startingMarkdown(DATE, {
			shortName: "Board",
			agendaStart: [
				{ title: "Welcome" },
				{ title: "Minutes", content: " Read them. " },
			],
			agendaEnd: [{ title: "Any other business" }],
		});
		expect(text).toBe(
			[
				"---",
				"date: 2026-12-24",
				"---",
				"",
				"## Welcome",
				"",
				"## Minutes",
				"",
				"Read them.",
				"",
				"",
				"## Any other business",
				"",
			]
				.join("\n")
				.replace(/\n+$/, "\n"),
		);
	});

	it("is only the front matter for a type without an agenda", () => {
		expect(
			startingMarkdown(DATE, {
				shortName: "Board",
				agendaStart: [],
				agendaEnd: [],
			}),
		).toBe("---\ndate: 2026-12-24\n---\n");
	});
});

describe("planned protocols of a plugin", () => {
	const type = {
		agendaStart: [{ title: "Welcome" }],
		agendaEnd: [{ title: "Close", content: "Thanks." }],
	};

	it("writes a date and time, the claimed keys and the agenda between the type's items", () => {
		const text = plannedMarkdown(type, {
			date: Temporal.PlainDateTime.from("2026-12-24T19:30"),
			frontMatter: { location: "Room 2", title: "Budget" },
			agenda: ["Budget", "Plans"],
		});
		expect(text).toBe(
			[
				"---",
				"date: 2026-12-24 19:30",
				'location: "Room 2"',
				'title: "Budget"',
				"---",
				"",
				"## Welcome",
				"",
				"## Budget",
				"",
				"## Plans",
				"",
				"## Close",
				"",
				"Thanks.",
				"",
			].join("\n"),
		);
	});

	it("writes a date alone when the meeting has no time, and no items without an agenda", () => {
		const text = plannedMarkdown(
			{ agendaStart: [], agendaEnd: [] },
			{ date: DATE, frontMatter: {}, agenda: [] },
		);
		expect(text).toBe("---\ndate: 2026-12-24\n---\n");
	});

	it("writes any value of a key, and a given text in place of the type's agenda", () => {
		const text = plannedMarkdown(type, {
			date: DATE,
			frontMatter: { attendees: ["anna"], place: undefined, public: true },
			agenda: [],
			markdown: "\n\nIntro\n\n## One\n\nText\n\n",
		});
		expect(text).toBe(
			'---\ndate: 2026-12-24\nattendees: ["anna"]\npublic: true\n---\n\nIntro\n\n## One\n\nText\n',
		);
	});

	it("refuses a claimed key that is not a plain name, or one of the core keys", () => {
		const input = { date: DATE, agenda: [] };
		expect(() =>
			plannedMarkdown(type, { ...input, frontMatter: { "Bad Key": "x" } }),
		).toThrow("cannot be claimed");
		expect(() =>
			plannedMarkdown(type, { ...input, frontMatter: { date: "2027-01-01" } }),
		).toThrow("cannot be claimed");
		expect(() =>
			plannedMarkdown(type, { ...input, frontMatter: { end: "20:00" } }),
		).toThrow("cannot be claimed");
	});
});
