/*
 * How the test kit reads and writes the text of a protocol for `ctx.protocols.edit`. The kit has no parser of the
 * document format, so this reads lines: fences, level-2 headings that start with `##`, and a front matter with
 * one key per line, whose value is JSON or plain text. The operations of a draft are the app's own. A test of
 * text that needs more of the format (list items, underlined headings, nested YAML) runs against the app.
 */
import type { DraftBlock, DraftId } from "../plugin/protocol-writes.ts";
import type { DraftEngine, DraftSection } from "../runtime/protocol-draft.ts";

const RULE = "---";
const FENCE = /^(`{3,}|~{3,})\s*([\w-]*)/;
const HEADING = /^##[ \t]+(.*)$/;
const ATTRIBUTES = /\{[^{}]*\}$/;

/** A line with its offsets. */
interface Line {
	readonly text: string;
	readonly start: number;
	readonly end: number;
}

function linesOf(text: string): Line[] {
	let start = 0;
	return text.split("\n").map((line) => {
		const from = start;
		start += line.length + 1;
		return { text: line, start: from, end: from + line.length };
	});
}

/** A front matter's value: JSON where it is JSON, else the text. */
function valueOf(written: string): unknown {
	try {
		return JSON.parse(written);
	} catch {
		return written;
	}
}

function dataOf(lines: readonly string[]): Record<string, unknown> {
	return Object.fromEntries(
		lines.flatMap((line) => {
			const match = /^([^\s:#][^:]*):\s*(.*)$/.exec(line);
			return match ? [[match[1]!, valueOf(match[2]!)]] : [];
		}),
	);
}

/** A date, with or without a time, stands without quotes, as the app writes it. */
const written = (value: unknown) =>
	typeof value === "string" && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(value)
		? value
		: JSON.stringify(value);

function dataLines(data: Readonly<Record<string, unknown>>): string[] {
	return Object.entries(data).map(
		([key, value]) => `${key}: ${written(value)}`,
	);
}

/** The lines of a front matter at the start of these lines, without its rules; `undefined` without one. */
function leading(lines: readonly string[]): readonly string[] | undefined {
	const close = lines[0] === RULE ? lines.indexOf(RULE, 1) : -1;
	return close === -1 ? undefined : lines.slice(1, close);
}

interface Fence {
	readonly mark: string;
	readonly lang: string;
	readonly open: number;
	/** The line that closes it, or the number of lines. */
	readonly close: number;
}

/** The fences of the text, outermost only, and the indexes of the lines outside them and the front matter. */
function scan(lines: readonly Line[]): { fences: Fence[]; outside: number[] } {
	const front = leading(lines.map(({ text }) => text));
	const fences: Fence[] = [];
	const outside: number[] = [];
	for (
		let index = front === undefined ? 0 : front.length + 2;
		index < lines.length;
		index += 1
	) {
		const match = FENCE.exec(lines[index]!.text);
		if (match === null) {
			outside.push(index);
			continue;
		}
		const mark = match[1]!;
		const found = lines.findIndex(
			({ text }, at) =>
				at > index &&
				text.startsWith(mark) &&
				text.replaceAll(mark[0]!, "").trim() === "",
		);
		const close = found === -1 ? lines.length : found;
		fences.push({ mark, lang: match[2]!, open: index, close });
		index = close;
	}
	return { fences, outside };
}

function attributesOf(heading: string): string {
	return ATTRIBUTES.exec(heading.trimEnd())?.[0] ?? "";
}

function anchorOf(title: string): string {
	return (
		title
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-+|-+$/g, "") || "item"
	);
}

function sections(text: string): DraftSection[] {
	const lines = linesOf(text);
	const headings = scan(lines).outside.flatMap((index) => {
		const written = HEADING.exec(lines[index]!.text)?.[1];
		return written === undefined ? [] : [{ line: lines[index]!, written }];
	});
	const used = new Map<string, number>();
	return headings.map(({ line, written }, index) => {
		const attributes = attributesOf(written);
		const internal = /\binternal\b/.test(attributes);
		const title = written
			.trimEnd()
			.slice(0, attributes === "" ? undefined : -attributes.length)
			.trim();
		const base = internal ? "internal" : anchorOf(title);
		const count = (used.get(base) ?? 0) + 1;
		used.set(base, count);
		return {
			anchor: count === 1 && !internal ? base : `${base}-${count}`,
			title,
			internal,
			attributes,
			start: line.start,
			headingEnd: line.end,
			end: headings[index + 1]?.line.start ?? text.length,
		};
	});
}

/** The blocks of the text, each with its fence. */
function found(text: string): { block: DraftBlock; fence: Fence }[] {
	const lines = linesOf(text);
	const items = sections(text);
	return scan(lines).fences.map((fence, position) => {
		const inside = lines
			.slice(fence.open + 1, fence.close)
			.map((line) => line.text);
		const front = leading(inside);
		const at = lines[fence.open]!.start;
		return {
			fence,
			block: {
				position,
				lang: fence.lang,
				internal: items.some(
					({ internal, start, end }) => internal && start < at && at < end,
				),
				data: dataOf(front ?? []),
				body: inside
					.slice(front === undefined ? 0 : front.length + 2)
					.join("\n"),
			},
		};
	});
}

/** The text without its internal agenda items, as the kit's public version after an edit. */
export function withoutInternalItems(text: string): string {
	return sections(text)
		.filter(({ internal }) => internal)
		.reduceRight(
			(rest, { start, end }) => rest.slice(0, start) + rest.slice(end),
			text,
		);
}

/** The ID of a block, on a line of its front matter, of a task line, and in a reference. */
const IDS =
	/(?<=^id: *"?)[\p{L}\p{N}-]+(?="?$)|(?<=^\s*[-*] \[.\] .*\{#)[\p{L}\p{N}-]+(?=[^{}]*\}$)|\[\[[^[\]\n]+\]\]/gmu;

/** What `IDS` matched, as the ID of an item or of a reference. */
const draftIdOf = (match: string): DraftId =>
	match.startsWith("[[")
		? { id: match.slice(2, -2), kind: "reference" }
		: { id: match, kind: "item" };

export const testDraftEngine: DraftEngine = {
	frontMatter: (text) => dataOf(leading(text.split("\n")) ?? []),
	withFrontMatter(text, key, value) {
		const lines = text.split("\n");
		const front = leading(lines);
		const rest =
			front === undefined ? ["", ...lines] : lines.slice(front.length + 2);
		const kept = [...(front ?? [])];
		const at = kept.findIndex((line) => line.startsWith(`${key}:`));
		const added = value === undefined ? [] : dataLines({ [key]: value });
		if (at === -1) kept.push(...added);
		else kept.splice(at, 1, ...added);
		if (front === undefined && added.length === 0) return text;
		return [RULE, ...kept, RULE, ...rest].join("\n");
	},
	sections,
	blocks: (text) => found(text).map(({ block }) => block),
	withBlock(text, position, update) {
		const { block, fence } = found(text)[position]!;
		const { data, body } = { ...block, ...update };
		const lines = text.split("\n");
		lines.splice(
			fence.open,
			fence.close - fence.open + 1,
			`${fence.mark}${fence.lang}`,
			...(Object.keys(data).length === 0
				? []
				: [RULE, ...dataLines(data), RULE]),
			...(body === "" ? [] : [body]),
			fence.mark,
		);
		return lines.join("\n");
	},
	withoutBlock(text, position, markdown) {
		const { fence } = found(text)[position]!;
		const lines = text.split("\n");
		lines.splice(fence.open, fence.close - fence.open + 1, markdown.trimEnd());
		return lines.join("\n");
	},
	ids: (text) => Array.from(text.matchAll(IDS), ([match]) => draftIdOf(match)),
	withIds: (text, names) =>
		text
			.replaceAll(IDS, (match) => {
				const { id, kind } = draftIdOf(match);
				const next = names.get(id);
				if (next === undefined) return match;
				if (kind === "reference") return next === null ? id : `[[${next}]]`;
				return next ?? "";
			})
			// What is left of an ID that was taken away.
			.replace(/^id: *(?:"")?\n/gm, "")
			.replace(/ \{#\}$/gm, "")
			.replace(/\{# /g, "{"),
	attributesOf,
};
