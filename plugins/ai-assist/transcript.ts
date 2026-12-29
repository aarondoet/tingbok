/*
 * A transcript is a list of passages, each with the time at which it begins. Passages are long enough to read and short
 * enough to say where an agenda item begins. Pure.
 */
import { PART_SECONDS } from "./types.ts";

/** What a service heard in a part. The starts of segments are in seconds. */
export type Heard = {
	text: string;
	segments?: { start: number; text: string }[] | undefined;
};

/** A passage of a part, with its start in seconds from the start of the recording. */
export type Passage = { at: number; text: string };

/** A passage ends with the first sentence that reaches this many characters, and after `LONGEST` in any case. */
const ENOUGH = 240;
const LONGEST = 600;

const SENTENCE_END = /[.!?…]["'”’»)]*$/;

/** The sentences of a text, and the words of one that never ends. */
const sentencesOf = (text: string): string[] =>
	text.match(/\S.*?(?:[.!?…]+["'”’»)]*(?=\s|$)|$)/gsu) ?? [];

/** Segments for a text without times: each begins where it would if everybody spoke at the same pace. */
function estimated(text: string, seconds: number) {
	let before = 0;
	return sentencesOf(text).map((sentence) => {
		const start = (before / text.length) * seconds;
		before += sentence.length + 1;
		return { start, text: sentence };
	});
}

/** The passages of a part. `number` counts the parts from 0, `seconds` is the length of the recording. */
export function passagesOf(
	{ text, segments }: Heard,
	{ number, seconds }: { number: number; seconds: number },
): Passage[] {
	const from = number * PART_SECONDS;
	const length = Math.min(PART_SECONDS, seconds - from);
	const pieces =
		segments === undefined || segments.length === 0
			? estimated(text, length)
			: segments;
	const passages: Passage[] = [];
	let open: Passage | undefined;
	for (const piece of pieces) {
		const words = piece.text.replace(/\s+/g, " ").trim();
		if (words === "") continue;
		if (open === undefined) {
			const start = Math.min(length, Math.max(0, piece.start));
			open = { at: Math.round(from + start), text: words };
			passages.push(open);
		} else open.text += ` ${words}`;
		if (
			open.text.length >= LONGEST ||
			(open.text.length >= ENOUGH && SENTENCE_END.test(open.text))
		) {
			open = undefined;
		}
	}
	return passages;
}

/** A time in a recording, such as `1:02:05`. */
export function clock(seconds: number): string {
	const two = (value: number) => String(value).padStart(2, "0");
	const minutes = Math.floor(seconds / 60);
	return `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}
