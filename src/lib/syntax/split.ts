/**
 * The splitter of the document format (SPEC §4.11, "Splitting"): it finds where the agenda blocks
 * of a text start. Block 0 (front matter and any text before the first agenda heading) always
 * starts at offset 0; every other block starts at an agenda heading, an ATX heading of level 2 at
 * column 0 that is not inside a fenced code block, an HTML block or the front matter.
 *
 * The scanner is conservative: a `##` line is a split point only when the scanner is certain that
 * it is a top-level heading. Anything it cannot classify stays in the preceding block, so a missed
 * split costs granularity and never changes a result. The splitter never throws.
 *
 * Pure and isomorphic: string operations only.
 */

/** A line of the text with its start offset; a trailing `\r` is not part of the line. */
interface Line {
	text: string;
	start: number;
}

/** The front matter fence: `---` alone on its line (trailing blanks allowed). */
const FRONT_MATTER_FENCE = /^---[ \t]*$/;
/** An opening code fence: up to three spaces, then three or more backticks or tildes. */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** A closing code fence: the same shape, with nothing after the fence characters. */
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** An ATX heading of level 2 at column 0: `##` followed by a space or the end of the line. */
const HEADING_2 = /^## |^##$/;
/** A line that may start an HTML block. Anything else is not HTML. */
const HTML_START = /^ {0,3}</;
/** HTML block start condition 1: `script`, `pre`, `style` or `textarea`. */
const HTML_RAW_START = /^ {0,3}<(script|pre|style|textarea)(?=[\t >]|$)/i;
const HTML_RAW_END = /<\/(script|pre|style|textarea)>/i;
const HTML_COMMENT_START = /^ {0,3}<!--/;
const HTML_PROCESSING_START = /^ {0,3}<\?/;
const HTML_DECLARATION_START = /^ {0,3}<![A-Za-z]/;
const HTML_CDATA_START = /^ {0,3}<!\[CDATA\[/;
const BLANK = /^[ \t]*$/;

/** The lines of a text: CommonMark's line endings are `\r\n`, `\r` and `\n`. */
function linesOf(text: string): Line[] {
	const lines: Line[] = [];
	const ending = /\r\n|\r|\n/g;
	let start = 0;
	for (
		let match = ending.exec(text);
		match !== null;
		match = ending.exec(text)
	) {
		lines.push({ text: text.slice(start, match.index), start });
		start = match.index + match[0].length;
	}
	lines.push({ text: text.slice(start), start });
	return lines;
}

/** The index of the line that closes the front matter, or -1 when the text has none. */
function frontMatterClose(lines: readonly Line[]): number {
	const first = lines[0];
	if (first === undefined || !FRONT_MATTER_FENCE.test(first.text)) {
		return -1;
	}
	return lines.findIndex(
		(line, index) => index > 0 && FRONT_MATTER_FENCE.test(line.text),
	);
}

/**
 * The offset where the body starts after the front matter: the start of the line that follows its
 * closing fence (the text's end when nothing follows). 0 when the text has no closed front matter.
 */
export function frontMatterEnd(text: string): number {
	const lines = linesOf(text);
	const close = frontMatterClose(lines);
	if (close === -1) {
		return 0;
	}
	return lines[close + 1]?.start ?? text.length;
}

/**
 * The HTML block that a line starts, or `undefined` when it starts none. Start conditions 1 to 5
 * end at their end marker (`end` tests a line for it, the start line included). Anything else that
 * starts with `<` (start conditions 6 and 7, and anything the scanner does not model) is `blank`:
 * it may be an HTML block or a paragraph, which the scanner cannot tell apart, so it ends at a
 * blank line.
 */
type HtmlStart =
	{ kind: "blank" } | { kind: "marker"; end: (text: string) => boolean };

function htmlStart(line: string): HtmlStart | undefined {
	if (!HTML_START.test(line)) {
		return undefined;
	}
	if (HTML_RAW_START.test(line)) {
		return { kind: "marker", end: (text) => HTML_RAW_END.test(text) };
	}
	if (HTML_COMMENT_START.test(line)) {
		return { kind: "marker", end: (text) => text.includes("-->") };
	}
	if (HTML_PROCESSING_START.test(line)) {
		return { kind: "marker", end: (text) => text.includes("?>") };
	}
	if (HTML_CDATA_START.test(line)) {
		return { kind: "marker", end: (text) => text.includes("]]>") };
	}
	if (HTML_DECLARATION_START.test(line)) {
		return { kind: "marker", end: (text) => text.includes(">") };
	}
	return { kind: "blank" };
}

/** Whether a line closes a fence opened with the given character and length. */
function closesFence(line: string, fence: { char: string; length: number }) {
	const match = FENCE_CLOSE.exec(line);
	if (match === null) {
		return false;
	}
	const run = match[1] as string;
	return run[0] === fence.char && run.length >= fence.length;
}

/**
 * The offsets where the blocks of a text start, in ascending order. The first is always 0
 * (block 0). Every other offset is the start of a line holding an agenda heading.
 */
export function splitStarts(text: string): number[] {
	const starts = [0];
	// A lone CR is a line ending that this scanner does not model: it cannot be certain of any
	// heading, so the whole text stays in block 0.
	if (/\r(?!\n)/.test(text)) {
		return starts;
	}
	const lines = linesOf(text);

	// The front matter, if the text opens with one, is never split. Without a closing fence the
	// scanner is not certain what is front matter, so nothing is split.
	let first = 0;
	const firstLine = lines[0];
	if (firstLine !== undefined && FRONT_MATTER_FENCE.test(firstLine.text)) {
		const close = frontMatterClose(lines);
		if (close === -1) {
			return starts;
		}
		first = close + 1;
	}

	let fence: { char: string; length: number } | undefined;
	// Set once a fence opens with indentation. Such a fence may sit inside a list item, which a line
	// at column 0 ends together with the fence, or it may not; the scanner does not model which, so
	// it splits nothing from then on (a missed split only costs granularity).
	let indentedFence = false;
	let raw: ((text: string) => boolean) | undefined;
	// A line that starts an HTML block of start conditions 6 or 7 may just as well be a paragraph
	// (those blocks cannot interrupt one). Until a blank line, the scanner does not know which, so
	// it splits nothing there, but it still looks for fences and raw HTML starts.
	let uncertain = false;
	// Set once a fence or raw block opens while the scanner is uncertain. The parser may read such a
	// line as text of an HTML block, so the fence or raw block the scanner tracks may not exist, and a
	// fence the parser opens later can run past a heading the scanner would split at. Like an
	// indented fence, it splits nothing from then on.
	let ambiguous = false;
	for (let index = first; index < lines.length; index++) {
		const line = lines[index] as Line;
		if (fence !== undefined) {
			if (closesFence(line.text, fence)) {
				fence = undefined;
			}
			continue;
		}
		if (raw !== undefined) {
			if (raw(line.text)) {
				raw = undefined;
			}
			continue;
		}
		if (BLANK.test(line.text)) {
			uncertain = false;
			continue;
		}
		const open = FENCE_OPEN.exec(line.text);
		// A backtick fence's info string may not contain a backtick; otherwise the line is text.
		if (
			open?.[1] !== undefined &&
			(open[1][0] !== "`" || !open[2]?.includes("`"))
		) {
			fence = { char: open[1][0] as string, length: open[1].length };
			indentedFence ||= line.text.startsWith(" ");
			ambiguous ||= uncertain;
			continue;
		}
		const start = htmlStart(line.text);
		if (start !== undefined) {
			if (start.kind === "blank") {
				uncertain = true;
			} else {
				ambiguous ||= uncertain;
				if (!start.end(line.text)) {
					raw = start.end;
				}
			}
			continue;
		}
		if (
			!uncertain &&
			!indentedFence &&
			!ambiguous &&
			line.start > 0 &&
			HEADING_2.test(line.text)
		) {
			starts.push(line.start);
		}
	}
	return starts;
}
