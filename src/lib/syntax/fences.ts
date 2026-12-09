/*
 * Fence blocks. A fenced code block whose info string is exactly the name of a
 * registered block type (its `lang` or an alias) becomes a `block` node: its front matter is read
 * with the `yaml` Document API, and its body is either parsed as Markdown into children (the
 * default) or kept as one raw string (`body: "text"`), which no other syntax reads.
 *
 * Parsing never throws. A broken front matter keeps the raw text and the error on the node, and
 * the schema check (`validateFrontMatter`) and the body lint (`lintRawBody`) are separate steps
 * that lint runs. Positions are those of the text the node was parsed from.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type {
	Diagnostic,
	LintContext,
	PluginDiagnostic,
	SyntaxContribution,
} from "@tingbok/plugin-sdk";
import type { Code, Content, Root } from "mdast";
import * as v from "valibot";
import type { GenericSchema } from "valibot";
import { type Document, parseDocument } from "yaml";
import { parseRuleId } from "./diagnostics.ts";
import { withoutSuppressionKey } from "./suppression.ts";

/** A registered block type, as the registry holds it. */
export interface BlockRegistration {
	readonly pluginId: string;
	readonly contribution: SyntaxContribution;
}

/** The block types the parser reads: the names they answer to, and a fingerprint of their rules. */
export interface BlockTable {
	/** The registration of the block type a `lang` or an alias names. */
	find(name: string): BlockRegistration | undefined;
	/** Changes whenever a block type's name, bare mode or body mode changes. */
	readonly fingerprint: string;
}

/** The message the front matter gets when its closing `---` line is missing. */
export const UNCLOSED_FRONT_MATTER = "the front matter is not closed";

/** The message the front matter gets when it is not a mapping of keys. */
export const NOT_A_MAPPING = "the front matter is not a mapping of keys";

/** The front matter of a block: its YAML text, its value and the YAML Document it was read from. */
export interface FrontMatter {
	/** The YAML text as written, without the `---` lines. */
	readonly source: string;
	/** The value; `{}` when there is none or it cannot be read. */
	readonly data: unknown;
	/** The YAML Document, which keeps comments, key order and quoting for serialisation. */
	readonly document?: Document;
	/** Why the front matter cannot be read. A block with an error still exists. */
	readonly error?: string;
	/** The lines between the block's opening fence and the first line of the front matter (0 or 1). */
	readonly line: number;
}

/** A block node of the document tree. Positions are those of the text it was parsed from. */
export interface BlockNode {
	readonly type: "block";
	/** `internal` for a block inside an internal part (see internal.ts); set by `markAccess`. */
	access: "public" | "internal";
	/** The type's name as the fence writes it: its `lang` or one of its aliases. */
	readonly lang: string;
	/** The plugin that registered the block type (`core` for core's own). */
	readonly pluginId: string;
	readonly frontMatter: FrontMatter;
	readonly position: Position;
	/** The offset of the body's first character in the text the block was parsed from. */
	readonly bodyOffset: number;
	/** The raw body of a `body: "text"` type. */
	readonly body?: string;
	/** The parsed Markdown body of every other type. */
	children?: Content[];
}

/** A position of a node of the tree. */
type Position = NonNullable<Code["position"]>;

/** How undelimited content is read, as the type declares it. */
type Bare = "yaml" | "markdown" | "text";

/** The result of splitting a fence's content into its front matter and its body. */
export interface BlockContent {
	readonly frontMatter: {
		readonly source: string;
		readonly error?: string;
		/** The lines before the front matter's first line, counted from the content's first line. */
		readonly line: number;
	};
	/** The body, as written. */
	readonly body: string;
	/** The offset of the body's first character in the content. */
	readonly bodyStart: number;
}

/** A line of content: its text without its line ending, and the offsets of its start and end. */
interface Line {
	readonly start: number;
	readonly text: string;
	readonly next: number;
}

const DELIMITER = "---";

function linesOf(content: string): Line[] {
	const lines: Line[] = [];
	let start = 0;
	while (start < content.length) {
		const newline = content.indexOf("\n", start);
		const end = newline === -1 ? content.length : newline;
		const next = newline === -1 ? content.length : newline + 1;
		lines.push({
			start,
			text: content.slice(start, end).replace(/\r$/, ""),
			next,
		});
		start = next;
	}
	return lines;
}

/**
 * Splits the content of a fence into front matter and body. A first line of `---` makes the strict
 * form, which ends at the next `---` line; otherwise the type's `bare` mode decides what the whole
 * content is. Never throws.
 */
export function splitBlockContent(content: string, bare: Bare): BlockContent {
	const lines = linesOf(content);
	const first = lines[0];
	if (first !== undefined && first.text === DELIMITER) {
		const close = lines.findIndex(
			(line, index) => index > 0 && line.text === DELIMITER,
		);
		if (close === -1) {
			return {
				frontMatter: {
					source: content.slice(first.next),
					error: UNCLOSED_FRONT_MATTER,
					line: 1,
				},
				body: "",
				bodyStart: content.length,
			};
		}
		const closing = lines[close] as Line;
		return {
			frontMatter: {
				source: content.slice(first.next, closing.start),
				line: 1,
			},
			body: content.slice(closing.next),
			bodyStart: closing.next,
		};
	}
	if (bare === "yaml") {
		return {
			frontMatter: { source: content, line: 0 },
			body: "",
			bodyStart: content.length,
		};
	}
	return { frontMatter: { source: "", line: 0 }, body: content, bodyStart: 0 };
}

/** The value of a front matter: its data and the YAML Document, or why it cannot be read. */
export interface FrontMatterValue {
	readonly data: unknown;
	readonly document?: Document;
	readonly error?: string;
}

/** Reads a front matter's YAML with the `yaml` Document API. Never throws. */
export function readFrontMatter(source: string): FrontMatterValue {
	if (source.trim() === "") {
		return { data: {} };
	}
	const document = parseDocument(source);
	const failure = document.errors[0];
	if (failure !== undefined) {
		return { data: {}, document, error: failure.message };
	}
	const data = document.toJS() ?? {};
	if (typeof data !== "object" || Array.isArray(data)) {
		return { data: {}, document, error: NOT_A_MAPPING };
	}
	return { data, document };
}

/**
 * A block's front matter read from its YAML. The `lint-ignore` key is taken out of the data, so
 * the schema and everything built from the data never see it (suppression.ts); the YAML Document
 * keeps it, so the serializer writes it back.
 */
function frontMatterOf(source: string, line: number): FrontMatter {
	const value = readFrontMatter(source);
	return { source, line, ...value, data: withoutSuppressionKey(value.data) };
}

/** The offset where the content of a fence starts: the line after its opening line. */
function contentStartOf(text: string, fenceStart: number): number {
	const newline = text.indexOf("\n", fenceStart);
	return newline === -1 ? text.length : newline + 1;
}

/** The number of line endings before an offset, plus one: the line number. */
export function lineAt(text: string, offset: number): number {
	return text.slice(0, offset).split("\n").length;
}

/** A position-carrying node of an mdast tree, as the shifting walk sees it. */
interface Positioned {
	type: string;
	position: Position;
	bodyOffset?: number;
	children?: Positioned[];
}

/** Moves a parsed tree from the start of its own text to an offset of a larger text. */
function moveTree(nodes: Positioned[], offset: number, lines: number): void {
	for (const node of nodes) {
		const { start, end } = node.position;
		node.position = {
			start: {
				line: start.line + lines,
				column: start.column,
				offset: (start.offset as number) + offset,
			},
			end: {
				line: end.line + lines,
				column: end.column,
				offset: (end.offset as number) + offset,
			},
		};
		if (node.type === "block") {
			node.bodyOffset = (node.bodyOffset as number) + offset;
		}
		if (node.children !== undefined) {
			moveTree(node.children, offset, lines);
		}
	}
}

/**
 * Parses the body of a Markdown block and moves its positions to the text. The body starts at the
 * beginning of a line, so only its line numbers and offsets change.
 */
function markdownChildren(
	body: string,
	bodyAt: number,
	text: string,
	parseBody: (body: string) => Root,
): Content[] {
	const children = parseBody(body).children as unknown as Positioned[];
	moveTree(children, bodyAt, lineAt(text, bodyAt) - 1);
	return children as unknown as Content[];
}

/** The body type of a registration: `text` is raw, every other is Markdown. */
function isRawBody(registration: BlockRegistration): boolean {
	return registration.contribution.body === "text";
}

/** Builds the block node of a fence whose info string names a registered type. */
function blockFrom(
	code: Code,
	text: string,
	registration: BlockRegistration,
	parseBody: (body: string) => Root,
): BlockNode {
	const position = code.position as Position;
	const contentStart = contentStartOf(text, position.start.offset as number);
	const bare: Bare = registration.contribution.bare ?? "markdown";
	const split = splitBlockContent(code.value, bare);
	const bodyAt = contentStart + split.bodyStart;
	const frontMatter: FrontMatter =
		split.frontMatter.error === undefined
			? frontMatterOf(split.frontMatter.source, split.frontMatter.line)
			: {
					source: split.frontMatter.source,
					line: split.frontMatter.line,
					data: {},
					error: split.frontMatter.error,
				};
	const base = {
		type: "block" as const,
		access: "public" as const,
		lang: code.lang as string,
		pluginId: registration.pluginId,
		frontMatter,
		position,
		bodyOffset: bodyAt,
	};
	if (isRawBody(registration)) {
		return { ...base, body: split.body };
	}
	return {
		...base,
		children: markdownChildren(split.body, bodyAt, text, parseBody),
	};
}

/** Whether a code node is a block: its info string is exactly a registered type name. */
function blockRegistrationOf(
	code: Code,
	table: BlockTable,
): BlockRegistration | undefined {
	if (!code.lang) {
		return undefined;
	}
	if ((code.meta ?? "").trim() !== "") {
		return undefined;
	}
	return table.find(code.lang);
}

/** A node of the tree as the replacement walk sees it. */
interface Container {
	type: string;
	children?: Container[];
}

/**
 * Replaces every fence that is a direct child of the document and names a registered block type
 * with a block node. A fence inside a list item or a block quote is not a block: its content lines
 * carry the container's prefix, so its offsets could not be exact, and it stays a code node. The
 * body of a block is parsed with `parseBody`, the same parser, as a document of its own, so blocks
 * nested in a body are replaced too. Other nodes are kept as they are.
 */
export function applyFences(
	tree: Root,
	text: string,
	table: BlockTable,
	parseBody: (body: string) => Root,
): Root {
	tree.children = (tree.children as unknown as Container[]).map((node) => {
		const registration =
			node.type === "code"
				? blockRegistrationOf(node as unknown as Code, table)
				: undefined;
		return registration === undefined
			? node
			: (blockFrom(
					node as unknown as Code,
					text,
					registration,
					parseBody,
				) as unknown as Container);
	}) as unknown as Root["children"];
	return tree;
}

/** The outcome of checking a front matter against its type's schema. */
export type FrontMatterCheck =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly issues: string[];
			/** The top-level keys whose values failed, once each. */
			readonly fields: string[];
	  };

/** Validates the front matter's data with the type's Valibot schema. */
export function validateFrontMatter(
	schema: GenericSchema,
	data: unknown,
): FrontMatterCheck {
	const result = v.safeParse(schema, data);
	if (result.success) {
		return { ok: true };
	}
	const fields = new Set<string>();
	for (const issue of result.issues) {
		const key = issue.path?.[0]?.key;
		if (typeof key === "string") {
			fields.add(key);
		}
	}
	return {
		ok: false,
		issues: result.issues.map((issue) => issue.message),
		fields: [...fields],
	};
}

/** A diagnostic as the host reports it, with its level set and before the suppression pass. */
export type BodyDiagnostic = Omit<Diagnostic, "suppression">;

/** The rule ID core reports when a plugin's check fails. */
const CRASHED = "core/lint-crashed";

/** A critical diagnostic for a plugin check that threw or reported something it may not. */
function crashed(
	block: BlockNode,
	text: string,
	pluginId: string,
	check: string,
): BodyDiagnostic {
	const start = block.position.start.offset as number;
	const end = block.position.end.offset as number;
	return {
		ruleId: CRASHED,
		level: "critical",
		anchor: {
			startLine: lineAt(text, start),
			endLine: lineAt(text, end),
			offsets: { start, end },
		},
		message: {
			key: "diagnostic_lint_crashed",
			inputs: { plugin: pluginId, check },
		},
	};
}

/**
 * Runs a type's `lintBody` hook on the raw body and maps its diagnostics to the document. The
 * hook's offsets are relative to the body; the lines are computed from `text`, the text the block
 * was parsed from. A throwing hook, a rule it did not declare, an instance a rule did not declare
 * as dynamic, or an offset outside the body makes the whole hook one critical `core/lint-crashed`
 * diagnostic that names the plugin (fail closed). Never throws.
 */
export function lintRawBody(
	block: BlockNode,
	registration: BlockRegistration,
	text: string,
	context: LintContext,
): BodyDiagnostic[] {
	const { contribution, pluginId } = registration;
	const hook = contribution.lintBody;
	const body = block.body;
	if (hook === undefined || body === undefined) {
		return [];
	}
	let found: PluginDiagnostic[];
	try {
		found = hook(body, block.frontMatter.data, context);
	} catch {
		return [crashed(block, text, pluginId, "lintBody")];
	}
	const rules = new Map(
		(contribution.lintRules ?? []).map((rule) => [rule.id, rule]),
	);
	const mapped: BodyDiagnostic[] = [];
	for (const diagnostic of found) {
		const parsed = parseRuleId(diagnostic.ruleId);
		const rule = parsed === undefined ? undefined : rules.get(parsed.base);
		const instanceAllowed =
			parsed?.instance === undefined || rule?.instances === "dynamic";
		const { start, end } = diagnostic.anchor.offsets;
		const inside = 0 <= start && start <= end && end <= body.length;
		if (rule === undefined || !instanceAllowed || !inside) {
			return [crashed(block, text, pluginId, "lintBody")];
		}
		const from = block.bodyOffset + start;
		const to = block.bodyOffset + end;
		mapped.push({
			ruleId: diagnostic.ruleId,
			level: rule.level,
			anchor: {
				startLine: lineAt(text, from),
				endLine: lineAt(text, to),
				offsets: { start: from, end: to },
			},
			message: diagnostic.message,
		});
	}
	return mapped;
}

/**
 * The plain text of a raw body for search: the type's `bodyText` hook, or the body verbatim.
 * `undefined` for a Markdown body, whose text the tree carries.
 */
export function plainTextOf(
	block: BlockNode,
	registration: BlockRegistration,
): string | undefined {
	if (block.body === undefined) {
		return undefined;
	}
	const bodyText = registration.contribution.bodyText;
	return bodyText === undefined
		? block.body
		: bodyText(block.body, block.frontMatter.data);
}
