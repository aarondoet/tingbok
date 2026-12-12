import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import {
	DESCRIPTION_LIMIT,
	protocolDescription,
	truncateAtWord,
} from "./description.ts";

describe("truncateAtWord", () => {
	it("keeps short text and collapses white space", () => {
		expect(truncateAtWord("  a   b\n c ", 20)).toBe("a b c");
	});

	it("cuts at a word boundary with an ellipsis", () => {
		const cut = truncateAtWord("alpha beta gamma delta", 14);
		expect(cut).toBe("alpha beta…");
		expect(cut.length).toBeLessThanOrEqual(14);
	});

	it("cuts inside a single long word and drops trailing punctuation", () => {
		expect(truncateAtWord("abcdefghijkl", 6)).toBe("abcde…");
		expect(truncateAtWord("one, two, three", 9)).toBe("one, two…");
	});
});

describe("protocolDescription in English", () => {
	useLocale("en");

	it("names the type, date, count and titles", () => {
		expect(
			protocolDescription({
				typeName: "Board",
				date: "2026-12-07",
				agendaTitles: ["Budget"],
			}),
		).toBe("Minutes of Board, 2026-12-07 · 1 agenda item: Budget");
		expect(
			protocolDescription({
				typeName: "Board",
				date: "2026-12-07",
				agendaTitles: ["Budget", "Plans"],
			}),
		).toBe("Minutes of Board, 2026-12-07 · 2 agenda items: Budget, Plans");
	});

	it("is shorter without agenda items and never longer than the limit", () => {
		expect(
			protocolDescription({ typeName: "Board", date: "d", agendaTitles: [] }),
		).toBe("Minutes of Board, d");
		const long = protocolDescription({
			typeName: "Board",
			date: "2026-12-07",
			agendaTitles: Array.from({ length: 40 }, (_, i) => `Item number ${i}`),
		});
		expect(long.length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
		expect(long.endsWith("…")).toBe(true);
	});
});

describe("protocolDescription in German", () => {
	useLocale("de");

	it("is localised", () => {
		expect(
			protocolDescription({
				typeName: "Vorstand",
				date: "2026-12-07",
				agendaTitles: ["Haushalt", "Pläne"],
			}),
		).toBe(
			"Protokoll von Vorstand, 2026-12-07 · 2 Tagesordnungspunkte: Haushalt, Pläne",
		);
	});
});
