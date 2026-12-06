/**
 * The wiki-link `[[target]]`: a reference to another item by its ID, without changing it
 * (SPEC §4.6). An in-repo micromark extension with its mdast handlers (ADR 0031). It takes
 * precedence over the label start, so `[[x]]` is never a link reference; anything that is not
 * a complete `[[…]]` falls back to ordinary text.
 */
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type {
	Construct,
	Extension,
	State,
	Tokenizer,
} from "micromark-util-types";
import { markdownLineEnding } from "micromark-util-character";
import { codes } from "micromark-util-symbol";
import type { Node as MdastNode } from "mdast";

/** A wiki-link node. `target` is the raw text between the brackets. */
export interface WikiLink extends MdastNode {
	type: "wikiLink";
	target: string;
}

declare module "micromark-util-types" {
	interface TokenTypeMap {
		wikiLink: "wikiLink";
		wikiLinkMarker: "wikiLinkMarker";
		wikiLinkTarget: "wikiLinkTarget";
	}
}

declare module "mdast" {
	interface PhrasingContentMap {
		wikiLink: WikiLink;
	}
	// Listed as a root content too, so that `Nodes` (what the handlers take) includes it.
	interface RootContentMap {
		wikiLink: WikiLink;
	}
}

const tokenizeWikiLink: Tokenizer = (effects, ok, nok) => {
	return open;

	/** At the first `[`. */
	function open(code: number | null): State | undefined {
		effects.enter("wikiLink");
		effects.enter("wikiLinkMarker");
		effects.consume(code as number);
		return second;
	}

	/** At the second `[`. */
	function second(code: number | null): State | undefined {
		if (code !== codes.leftSquareBracket) {
			return nok(code);
		}
		effects.consume(code);
		effects.exit("wikiLinkMarker");
		return targetStart;
	}

	/** At the first character of the target, which must not be empty. */
	function targetStart(code: number | null): State | undefined {
		if (!isTargetCharacter(code)) {
			return nok(code);
		}
		effects.enter("wikiLinkTarget");
		return target(code);
	}

	/** Inside the target. */
	function target(code: number | null): State | undefined {
		if (code === codes.rightSquareBracket) {
			effects.exit("wikiLinkTarget");
			return closeFirst(code);
		}
		if (!isTargetCharacter(code)) {
			return nok(code);
		}
		effects.consume(code as number);
		return target;
	}

	/** At the first closing `]` (the target state only enters here on one). */
	function closeFirst(code: number | null): State | undefined {
		effects.enter("wikiLinkMarker");
		effects.consume(code);
		return closeSecond;
	}

	/** At the second closing `]`. */
	function closeSecond(code: number | null): State | undefined {
		if (code !== codes.rightSquareBracket) {
			return nok(code);
		}
		effects.consume(code);
		effects.exit("wikiLinkMarker");
		effects.exit("wikiLink");
		return ok;
	}
};

/** Anything but the end of the text, a bracket or a line ending. */
function isTargetCharacter(code: number | null): code is number {
	return (
		code !== codes.eof &&
		code !== codes.leftSquareBracket &&
		code !== codes.rightSquareBracket &&
		!markdownLineEnding(code)
	);
}

const wikiLinkConstruct: Construct = {
	name: "wikiLink",
	tokenize: tokenizeWikiLink,
};

/** The micromark syntax: `[` starts a wiki-link attempt. Extensions are tried before the label start. */
export const wikiLinkSyntax: Extension = {
	text: { [codes.leftSquareBracket]: wikiLinkConstruct },
};

/** The mdast side: a `wikiLink` node whose `target` is the raw text of the target. */
export const wikiLinkFromMarkdown: FromMarkdownExtension = {
	enter: {
		wikiLink(token) {
			this.enter({ type: "wikiLink", target: "" } as WikiLink, token);
		},
	},
	exit: {
		wikiLinkTarget(token) {
			const node = this.stack[this.stack.length - 1] as WikiLink;
			node.target = this.sliceSerialize(token);
		},
		wikiLink(token) {
			this.exit(token);
		},
	},
};
