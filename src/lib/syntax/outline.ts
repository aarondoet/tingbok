/**
 * The agenda outline of a protocol text: the lines of its `##` headings, in document order (the
 * agenda items; see `split.ts`). The collaboration server compares the outline before and after an
 * update to enforce the agenda lock, and the editors compare it to keep structural edits out while
 * the lock is shown.
 *
 * Pure and isomorphic: string operations only.
 */
import { splitStarts } from "./split.ts";

/** The heading line that starts the block at `start`, without a line ending and trailing blanks. */
function headingLine(text: string, start: number): string {
	const rest = text.slice(start);
	const end = rest.search(/\r\n|\r|\n/);
	const line = end === -1 ? rest : rest.slice(0, end);
	return line.replace(/[ \t]+$/, "");
}

/** An agenda heading line: `##` followed by a space or the end of the line. */
const AGENDA_HEADING = /^## |^##$/;

/**
 * The agenda headings of `text`. Block 0 (front matter, text before the first heading) starts at
 * offset 0 and holds no heading unless the text opens with one, so each block start is checked
 * for the heading shape rather than skipping block 0.
 */
export function agendaOutline(text: string): string[] {
	return splitStarts(text)
		.map((start) => headingLine(text, start))
		.filter((line) => AGENDA_HEADING.test(line));
}

/** Whether two outlines hold the same headings in the same order. */
export function sameOutline(
	a: readonly string[],
	b: readonly string[],
): boolean {
	return a.length === b.length && a.every((title, index) => title === b[index]);
}
