/**
 * The task-status extension (SPEC §4.5). GFM's task list only knows `[ ]` and `[x]`, so the
 * syntax package leaves it out and adds this one: the first content of a list item may start
 * with `[c]`, where `c` is any registered status character, followed by whitespace and content.
 * The list item gets its character as `status`; the rest of the paragraph is unchanged. The
 * construct follows micromark's GFM task-list item, including its first-content flag.
 */
import type { ListItem } from "mdast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type {
	Construct,
	Extension,
	State,
	TokenizeContext,
} from "micromark-util-types";
import { markdownLineEnding, markdownSpace } from "micromark-util-character";
import { codes } from "micromark-util-symbol";

/** The status characters of the core registry (SPEC §4.5): open, in progress, waiting, done, closed. */
export const CORE_STATUS_CHARS: readonly string[] = [" ", "/", "?", "x", "-"];

declare module "micromark-util-types" {
	interface TokenTypeMap {
		taskStatus: "taskStatus";
		taskStatusMarker: "taskStatusMarker";
		taskStatusValue: "taskStatusValue";
		taskStatusWhitespace: "taskStatusWhitespace";
	}
}

declare module "mdast" {
	interface ListItem {
		/** The registered status character of a task line (SPEC §4.5). */
		status?: string;
	}
}

/**
 * micromark sets this flag on the tokenizer while it handles the first content of a list item
 * (micromark-util-subtokenize). It is not in the public types, so it is declared here.
 */
interface TokenizeContextWithFirstContent extends TokenizeContext {
	_gfmTasklistFirstContentOfListItem?: boolean;
}

/** The code point of a status character; throws when the value is not exactly one code point. */
function statusCodePoint(char: string): number {
	const code = char.codePointAt(0);
	if (code === undefined || String.fromCodePoint(code) !== char) {
		throw new RangeError(
			`A status must be exactly one character: ${JSON.stringify(char)}`,
		);
	}
	return code;
}

/** The micromark syntax for the given status characters. */
export function taskStatusSyntax(statusChars: readonly string[]): Extension {
	const allowed = new Set(statusChars.map(statusCodePoint));
	const construct: Construct = {
		name: "taskStatus",
		tokenize(this: TokenizeContextWithFirstContent, effects, ok, nok) {
			/** At the `[`, which must be the first thing of the first content of a list item. */
			const open = (code: number | null): State | undefined => {
				if (
					this.previous !== codes.eof ||
					!this._gfmTasklistFirstContentOfListItem
				) {
					return nok(code);
				}
				effects.enter("taskStatus");
				effects.enter("taskStatusMarker");
				effects.consume(code as number);
				effects.exit("taskStatusMarker");
				return inside;
			};

			/** At the status character: any registered one. */
			function inside(code: number | null): State | undefined {
				if (code === null || !allowed.has(code)) {
					return nok(code);
				}
				effects.enter("taskStatusValue");
				effects.consume(code);
				effects.exit("taskStatusValue");
				return close;
			}

			/** At the closing `]`. */
			function close(code: number | null): State | undefined {
				if (code !== codes.rightSquareBracket) {
					return nok(code);
				}
				effects.enter("taskStatusMarker");
				effects.consume(code);
				effects.exit("taskStatusMarker");
				effects.exit("taskStatus");
				return after;
			}

			/** After the `]`: whitespace and then content, or a line ending. */
			function after(code: number | null): State | undefined {
				if (code === codes.eof) {
					return nok(code);
				}
				if (markdownLineEnding(code)) {
					return ok(code as number);
				}
				if (markdownSpace(code)) {
					effects.enter("taskStatusWhitespace");
					effects.consume(code as number);
					return whitespace;
				}
				return nok(code);
			}

			/** In the whitespace that separates the status from the content. */
			function whitespace(code: number | null): State | undefined {
				if (markdownSpace(code)) {
					effects.consume(code as number);
					return whitespace;
				}
				if (code === codes.eof) {
					return nok(code);
				}
				effects.exit("taskStatusWhitespace");
				return ok(code as number);
			}

			return open;
		},
	};
	return { text: { [codes.leftSquareBracket]: construct } };
}

/** The mdast side: the list item of a task status gets its character as `status`. */
export const taskStatusFromMarkdown: FromMarkdownExtension = {
	exit: {
		taskStatusValue(token) {
			// The status sits in a paragraph, which sits in the list item.
			const item = this.stack[this.stack.length - 2] as ListItem;
			item.status = this.sliceSerialize(token);
		},
	},
};
