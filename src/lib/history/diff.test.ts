import { describe, expect, it } from "vitest";
import type { VersionSpan } from "#lib/server/db/schema/collab.ts";
import { authorKeyOf, authorStyleOf, AUTHOR_STYLES } from "./author.ts";
import { authoredSegments, diffVersions } from "./diff.ts";

const span = (
	length: number,
	author: VersionSpan["author"],
	userId: string | null = null,
	at: string | null = "2026-12-01T10:00:00Z",
): VersionSpan => ({ length, author, userId, keyId: null, at });

describe("authoredSegments", () => {
	it("splits the text at the span boundaries", () => {
		const segments = authoredSegments({
			markdown: "abcdef",
			spans: [span(2, "user", "u1"), span(4, "system")],
		});
		expect(segments.map((s) => [s.text, s.author.kind])).toEqual([
			["ab", "user"],
			["cdef", "system"],
		]);
		expect(segments[0]!.author).toEqual({ kind: "user", userId: "u1" });
	});

	it("names the API key of an API span, and never a user", () => {
		const segments = authoredSegments({
			markdown: "abc",
			spans: [{ ...span(3, "api"), keyId: "key-1" }],
		});
		expect(segments[0]!.author).toEqual({ kind: "api", keyId: "key-1" });
	});

	it("gives text without spans an unknown author", () => {
		expect(authoredSegments({ markdown: "abc", spans: null })).toEqual([
			{ change: "same", text: "abc", author: { kind: "unknown" }, at: null },
		]);
	});

	it("gives text the spans do not cover an unknown author", () => {
		const segments = authoredSegments({
			markdown: "abcd",
			spans: [span(2, "user", "u1")],
		});
		expect(segments.map((s) => [s.text, s.author.kind])).toEqual([
			["ab", "user"],
			["cd", "unknown"],
		]);
	});

	it("reports an unknown span as an unknown author", () => {
		const [segment] = authoredSegments({
			markdown: "ab",
			spans: [span(2, "unknown", null, null)],
		});
		expect(segment!.author).toEqual({ kind: "unknown" });
	});

	it("shows nothing for an empty text", () => {
		expect(authoredSegments({ markdown: "", spans: [] })).toEqual([]);
	});
});

describe("diffVersions", () => {
	const older = {
		markdown: "one\ntwo\nthree\n",
		spans: [span(14, "user", "u1")],
	};
	const newer = {
		markdown: "one\n2\nthree\nfour\n",
		spans: [
			span(4, "user", "u1"),
			span(2, "user", "u2"),
			span(11, "user", "u1"),
		],
	};

	it("takes added text from the newer spans and removed text from the older", () => {
		const segments = diffVersions(older, newer);
		expect(segments.map((s) => [s.change, s.text])).toEqual([
			["same", "one\n"],
			["removed", "two\n"],
			["added", "2\n"],
			["same", "three\n"],
			["added", "four\n"],
		]);
		const added = segments.find((s) => s.change === "added")!;
		expect(added.author).toEqual({ kind: "user", userId: "u2" });
		expect(segments.find((s) => s.change === "removed")!.author).toEqual({
			kind: "user",
			userId: "u1",
		});
	});

	it("marks identical texts as unchanged", () => {
		expect(diffVersions(older, older).every((s) => s.change === "same")).toBe(
			true,
		);
	});

	it("rebuilds both texts from the segments", () => {
		const segments = diffVersions(older, newer);
		const text = (kinds: string[]) =>
			segments
				.filter((s) => kinds.includes(s.change))
				.map((s) => s.text)
				.join("");
		expect(text(["same", "added"])).toBe(newer.markdown);
		expect(text(["same", "removed"])).toBe(older.markdown);
	});
});

describe("author styles", () => {
	it("keys users by id, with a key for a deleted user", () => {
		expect(authorKeyOf({ kind: "user", userId: "u1" })).toBe("user:u1");
		expect(authorKeyOf({ kind: "user", userId: null })).toBe("user:deleted");
		expect(authorKeyOf({ kind: "system" })).toBe("system");
		expect(authorKeyOf({ kind: "api", keyId: "k1" })).toBe("api:k1");
		expect(authorKeyOf({ kind: "api", keyId: null })).toBe("api:deleted");
		expect(authorKeyOf({ kind: "unknown" })).toBe("unknown");
	});

	it("gives the same key the same style, within the defined range", () => {
		expect(authorStyleOf("user:u1")).toBe(authorStyleOf("user:u1"));
		for (const key of ["a", "b", "user:x", "system", "unknown"]) {
			expect(authorStyleOf(key)).toBeLessThan(AUTHOR_STYLES);
		}
	});
});
