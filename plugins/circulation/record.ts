/*
 * The record of a resolution in the minutes: one block for each, all under one agenda item. The text is quoted, so what
 * somebody wrote into a resolution never becomes markup of the protocol. Pure.
 */
import type { ProtocolDraft, SyntaxRoot } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	BLOCK_LANG,
	type Counts,
	ENDED,
	type Ended,
	NUMBER,
	TITLE_MAX,
} from "./types.ts";

const COUNTS = /^\d+(?:\.\d+)?\/\d+(?:\.\d+)?\/\d+(?:\.\d+)?$/;
const people = v.optional(v.array(v.string()));

export const recordBlock = v.object({
	resolution: v.pipe(v.string(), v.regex(NUMBER)),
	title: v.optional(v.pipe(v.string(), v.maxLength(TITLE_MAX))),
	/** The day it was decided or withdrawn. */
	date: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/))),
	result: v.optional(v.picklist(ENDED)),
	/** For, against and abstained. */
	votes: v.optional(v.pipe(v.string(), v.regex(COUNTS))),
	weightedVotes: v.optional(v.pipe(v.string(), v.regex(COUNTS))),
	/** How many of the votes came through a personal link. */
	byLink: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
	motion: v.optional(v.pipe(v.string(), v.regex(/^M-\d+$/))),
	voters: v.optional(
		v.object({ for: people, against: people, abstain: people }),
	),
});
export type RecordData = v.InferOutput<typeof recordBlock>;

/** The names of those who chose each option. */
export type Names = Record<keyof Counts, string[]>;

export const compactCounts = ({ for: yes, against, abstain }: Counts) =>
	`${yes}/${against}/${abstain}`;

/** What the record says about a resolution. */
export interface Recorded {
	number: string;
	title: string;
	body: string;
	date: string;
	state: Ended;
	result?: { counts: Counts; weights?: Counts };
	byLink: number;
	motionId?: string;
	names?: Names;
}

const recordData = (from: Recorded): RecordData => ({
	resolution: from.number,
	title: from.title,
	date: from.date,
	result: from.state,
	...(from.result === undefined
		? {}
		: {
				votes: compactCounts(from.result.counts),
				...(from.result.weights === undefined
					? {}
					: { weightedVotes: compactCounts(from.result.weights) }),
			}),
	...(from.byLink === 0 ? {} : { byLink: from.byLink }),
	...(from.motionId === undefined ? {} : { motion: from.motionId }),
	...(from.names === undefined ? {} : { voters: from.names }),
});

/** Plain text as Markdown that reads the same: every character that could mean something is escaped. */
export const quoted = (text: string): string =>
	text
		.split(/\n[^\S\n]*\n\s*/)
		.map((paragraph) =>
			paragraph
				.split("\n")
				.map((line) =>
					line
						.trim()
						.replace(/[\\`*_[\]{}<>|~$@#^=&!:]/g, String.raw`\$&`)
						.replace(/^([-+]|\d+[.)])/, (start) =>
							start.length === 1
								? `\\${start}`
								: `${start.slice(0, -1)}\\${start.slice(-1)}`,
						),
				)
				.join("\\\n"),
		)
		.join("\n\n")
		.trim();

const EMPTY = `\`\`\`${BLOCK_LANG}\n\`\`\``;

/** Writes a resolution into a protocol, unless it stands there already. */
export function insertRecord(
	draft: ProtocolDraft,
	recorded: Recorded,
	heading: string,
): void {
	const blocks = () => draft.blocks(BLOCK_LANG);
	if (blocks().some(({ data }) => data["resolution"] === recorded.number)) {
		return;
	}
	const item = draft.agenda.find(({ title }) => title === heading);
	if (item === undefined) draft.addItem({ title: heading, content: EMPTY });
	else {
		draft.updateItem(item.anchor, {
			content: [item.content.trim(), EMPTY].filter(Boolean).join("\n\n"),
		});
	}
	// The new block is the only one without a number, or the last of them.
	const added = blocks().findLast(({ data }) => !("resolution" in data))!;
	draft.updateBlock(added.position, {
		data: recordData(recorded),
		body: quoted(recorded.body),
	});
}

interface Node {
	type: string;
	children?: Node[];
	[key: string]: unknown;
}

/** The numbers of the resolutions that a text records, without those in internal parts. */
export function recordedIn(tree: SyntaxRoot): Set<string> {
	const found = new Set<string>();
	const visit = (node: Node) => {
		if (node.type === "block" && node["lang"] === BLOCK_LANG) {
			const { data } = node["frontMatter"] as {
				data?: Record<string, unknown>;
			};
			const parsed = v.safeParse(recordBlock, data);
			if (parsed.success && node["access"] === "public") {
				found.add(parsed.output.resolution);
			}
		}
		for (const child of node.children ?? []) visit(child);
	};
	visit(tree);
	return found;
}
