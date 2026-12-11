import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	AUTHOR_STYLES,
	type AuthorSpan,
	authorClassOf,
	authorLegend,
	authorRanges,
	authorshipMarks,
} from "./authorship.ts";

const when = Temporal.Instant.from("2026-12-10T08:30:00Z");
const en = { locale: "en", timeZone: "UTC" };

describe("authorClassOf", () => {
	it("gives an author a style of the defined range, the same every time", () => {
		const first = authorClassOf("anna");
		expect(authorClassOf("anna")).toBe(first);
		const index = Number(first.split("cm-author-")[1]);
		expect(index).toBeGreaterThanOrEqual(0);
		expect(index).toBeLessThan(AUTHOR_STYLES);
		expect(first.startsWith("cm-author ")).toBe(true);
	});

	it("can give different authors different styles", () => {
		const styles = new Set(
			["anna", "ben", "carla", "dora", "emil", "frida", "gustav"].map(
				authorClassOf,
			),
		);
		expect(styles.size).toBeGreaterThan(1);
	});
});

describe("authorLegend", () => {
	it("lists each author once, in the order they first appear", () => {
		const spans: AuthorSpan[] = [
			{ text: "a", author: "Anna", at: when },
			{ text: "b", author: "Ben", at: null },
			{ text: "c", author: "Anna", at: when },
		];
		expect(authorLegend(spans).map((entry) => entry.author)).toEqual([
			"Anna",
			"Ben",
		]);
		expect(authorLegend([])).toEqual([]);
	});
});

describe("authorRanges", () => {
	it("places consecutive spans and clamps them to the text", () => {
		const spans: AuthorSpan[] = [
			{ text: "Hello ", author: "Anna", at: when },
			{ text: "world", author: "Ben", at: when },
		];
		const ranges = authorRanges(spans, 8);
		expect(ranges.map(({ from, to }) => [from, to])).toEqual([
			[0, 6],
			[6, 8],
		]);
	});

	it("skips empty spans", () => {
		const spans: AuthorSpan[] = [{ text: "", author: "Anna", at: when }];
		expect(authorRanges(spans, 5)).toEqual([]);
	});
});

describe("authorshipMarks", () => {
	it("marks each span with its author's style and a tooltip with the author and the time", () => {
		const marks = authorshipMarks(
			[
				{ text: "one", author: "Anna", at: when },
				{ text: "two", author: "Ben", at: null },
			],
			6,
			en,
		);
		const found: { from: number; to: number; title: unknown }[] = [];
		marks.between(0, 6, (from, to, value) => {
			found.push({
				from,
				to,
				title: (value.spec as { attributes: { title: string } }).attributes
					.title,
			});
		});
		expect(found.map(({ from, to }) => [from, to])).toEqual([
			[0, 3],
			[3, 6],
		]);
		expect(found[0]!.title).toContain("Anna");
		expect(found[1]!.title).toBe("Written before authorship was recorded");
	});
});
