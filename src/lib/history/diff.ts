/**
 * The diff between two versions of a protocol's text, with the author of every piece (P5-11). It is
 * pure and runs on the server: the page sends the result, so a reader without JavaScript sees it too.
 *
 * Lines are compared (`diffLines`); a piece that stays or is added takes its authors from the newer
 * version's spans, a piece that is removed from the older version's. A piece is split wherever the
 * author changes, so each segment has one author.
 */
import { diffLines } from "diff";
import type { VersionSpan } from "#lib/server/db/schema/collab.ts";

/** A version's text with the author of each of its runs; `spans` is null for a version without them. */
export type DiffSide = { markdown: string; spans: VersionSpan[] | null };

/** The author of a piece: a person by id, a system API key by id, the server, or nobody known. */
export type DiffAuthor =
	| { kind: "user"; userId: string | null }
	| { kind: "system" }
	| { kind: "api"; keyId: string | null }
	| { kind: "unknown" };

export type DiffSegment = {
	change: "same" | "added" | "removed";
	text: string;
	author: DiffAuthor;
	/** The ISO instant the piece was written, when known. */
	at: string | null;
};

/** The author a span records. */
function authorOf(span: VersionSpan | undefined): DiffAuthor {
	if (!span || span.author === "unknown") return { kind: "unknown" };
	if (span.author === "system") return { kind: "system" };
	if (span.author === "api") return { kind: "api", keyId: span.keyId };
	return { kind: "user", userId: span.userId };
}

/** The segments of `text[from, from + length)`, split at the span boundaries. */
function segmentsOf(
	side: DiffSide,
	from: number,
	length: number,
	change: DiffSegment["change"],
): DiffSegment[] {
	const spans = side.spans ?? [];
	const out: DiffSegment[] = [];
	let offset = 0;
	const end = from + length;
	for (const span of spans) {
		const spanEnd = offset + span.length;
		const start = Math.max(offset, from);
		const stop = Math.min(spanEnd, end);
		if (start < stop) {
			out.push({
				change,
				text: side.markdown.slice(start, stop),
				author: authorOf(span),
				at: span.at,
			});
		}
		offset = spanEnd;
		if (offset >= end) break;
	}
	const covered = out.reduce((total, part) => total + part.text.length, 0);
	if (covered < length) {
		// Text the spans do not cover (a version without spans, or a rounding error): unknown author.
		out.push({
			change,
			text: side.markdown.slice(from + covered, end),
			author: { kind: "unknown" },
			at: null,
		});
	}
	return out;
}

/**
 * The line diff from `older` to `newer`. Concatenating the `same` and `added` segments gives the newer
 * text, and the `same` and `removed` segments the older one.
 */
export function diffVersions(older: DiffSide, newer: DiffSide): DiffSegment[] {
	const parts = diffLines(older.markdown, newer.markdown);
	const out: DiffSegment[] = [];
	let oldOffset = 0;
	let newOffset = 0;
	for (const part of parts) {
		const length = part.value.length;
		if (part.removed) {
			out.push(...segmentsOf(older, oldOffset, length, "removed"));
			oldOffset += length;
		} else if (part.added) {
			out.push(...segmentsOf(newer, newOffset, length, "added"));
			newOffset += length;
		} else {
			out.push(...segmentsOf(newer, newOffset, length, "same"));
			oldOffset += length;
			newOffset += length;
		}
	}
	return out;
}

/** One side as segments with their authors, for reading a version (no changes marked). */
export function authoredSegments(side: DiffSide): DiffSegment[] {
	return segmentsOf(side, 0, side.markdown.length, "same");
}
