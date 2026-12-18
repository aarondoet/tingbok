/*
 * The lint engine: runs the core rules over a parsed protocol and returns
 * its diagnostics, sorted by position. A rule reports with its catalogue ID, level and message; the
 * engine takes the level from the catalogue, so a rule can never report another one.
 *
 * Every core rule has its catalogue entry (`rules.ts`), but only the rules listed in
 * `DETECTED_CORE_RULES` are detected here. The others report through the tasks that own their
 * input (internal parts, nesting, people, meeting types). Block-scope rules run once per
 * agenda block and see that block with absolute positions; document-scope rules run once on the
 * combined tree. Rules that read the front matter run on block 0 alone.
 *
 * The full parse (`parse`) and the split parse (`parseBlocks` with `combine`) of the same text give
 * the same diagnostics: `lintRoot` groups a full tree's top-level nodes by the splitter's block
 * starts, and `lintCombined` reads the blocks of a split parse. The suppression pass runs last,
 * through `applySuppressions` (suppression-pass.ts).
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { MotionLintData } from "@tingbok/plugin-sdk";
import type { Context, Diagnostic, ProtocolTree } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { GenericSchema } from "valibot";
import type { Node as MdastNode, Root } from "mdast";
import { type CombinedTree, blockNodes, toRoot } from "./combine.ts";
import {
	type BlockNode,
	lintRawBody,
	readFrontMatter,
	validateFrontMatter,
} from "./fences.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import {
	effectiveSchema,
	type MeetingTypeDefinition,
	type PluginClaim,
	unclaimedKeys,
} from "./frontmatter.ts";
import {
	type AttachmentEntry,
	imageFindings,
	missingAlt,
	rawImages,
} from "./images.ts";
import {
	type Marked,
	publicTitleOf,
	redundantMarkers,
	startsScope,
	titleSchema,
} from "./internal.ts";
import {
	checkIds,
	checkItem,
	type Item,
	itemOf,
	type Report,
} from "./item-rules.ts";
import { checkMotion } from "./motion-rules.ts";
import { nestingViolations } from "./nesting.ts";
import type { Registration, SyntaxRegistry } from "./registry.ts";
import { splitStarts } from "./split.ts";
import { isSuppressionNode, type Loose } from "./suppression.ts";
import {
	applySuppressions,
	buildRuleIndex,
	type RuleDeclaration,
} from "./suppression-pass.ts";
import { CORE_RULES, type CoreRule, coreRule } from "./rules.ts";
import {
	type PluginRuleContext,
	type RuleScope,
	runPluginRules,
} from "./plugin-rules.ts";

/** A person of the people directory (the people registry, P8-0). Empty until that task. */
export interface DirectoryEntry {
	readonly name: string;
	readonly archived?: boolean;
}

/**
 * An ID that another protocol used, as the plugin that owns its namespace reports it. `status` and `body` are
 * given only for occurrences in protocols before this one that the reader may read, earliest first.
 */
export interface EarlierOccurrence {
	readonly id: string;
	readonly protocolId: string;
	readonly status?: string;
	readonly body?: string;
}

/**
 * Another protocol of the same type, with the date its front matter writes (`YYYY-MM-DD` or `YYYY-MM-DD HH:mm`).
 * Given only for protocols the reader may read, so a diagnostic never reveals one the reader cannot see.
 */
export interface SameDate {
	readonly protocolId: string;
	readonly date: string;
}

/** What the rules may read beyond the text: the locale and time zone, and the data of other tasks. */
export interface LintContext extends Context {
	readonly directory: readonly DirectoryEntry[];
	readonly attendees: readonly string[];
	/** The data of the rules about motions; without it none of them runs. */
	readonly motions?: MotionLintData;
	readonly earlierOccurrences: readonly EarlierOccurrence[];
	/** The other protocols of the same type the reader may read, for the date-ambiguity rule. */
	readonly sameDate?: readonly SameDate[];
	/** The ID namespaces whose plugin listed every ID it knows; unknown IDs are judged only for these. */
	readonly knownNamespaces?: readonly string[];
	/** The current instant, for the rules about reminders; without it nothing counts as past. */
	readonly now?: Temporal.Instant;
	/** When the protocol first became a draft: the base of a relative reminder. */
	readonly draftedAt?: Temporal.Instant;
	/** The protocol's attachments, which images may embed by name. Empty when the caller has none. */
	readonly attachments: readonly AttachmentEntry[];
}

/** What a lint run takes besides the tree. */
export interface LintOptions {
	/** The registry, for the block types a fence names and the nesting matrix. */
	readonly registry: Pick<
		SyntaxRegistry,
		"blockFor" | "nesting" | "taskLineOwner" | "registrations" | "parseOptions"
	>;
	readonly context: LintContext;
	/** The protocol's meeting type. Without it, the protocol's front matter is not checked against a schema. */
	readonly meetingType?: MeetingTypeDefinition;
	/** The front-matter keys of the enabled plugins. */
	readonly claims?: readonly PluginClaim[];
	/**
	 * The protocol's front-matter schema, already compiled (the server's cache of effective schemas). When
	 * given, it is used instead of compiling `meetingType` and `claims` again for the schema check.
	 */
	readonly schema?: GenericSchema;
	/**
	 * The lint rules of the bundled plugins, enabled or not, from their manifests. A suppression naming
	 * a rule of a disabled plugin is unused rather than unknown.
	 */
	readonly bundledRules?: readonly RuleDeclaration[];
	/**
	 * The protocol, its type and the settings snapshot that the plugins' lint rules read. Without it a
	 * lint run takes no plugin rule (the lint command, which knows the core syntax only, has none).
	 */
	readonly rules?: PluginRuleContext;
}

/** The core rules this engine detects. Every other core rule waits for the task that owns its input. */
export const DETECTED_CORE_RULES: readonly string[] = [
	"core/unresolved-mention",
	"core/archived-reference",
	"core/schema-invalid",
	"core/date-missing",
	"core/date-ambiguous",
	"core/body-not-allowed",
	"core/lint-crashed",
	"core/unknown-block",
	"core/nesting",
	"core/duplicate-id",
	"core/external-image",
	"core/image-attachment",
	"core/image-alt",
	"core/unknown-flag",
	"core/unknown-status",
	"core/malformed-attributes",
	"core/unknown-key",
	"core/internal-title",
	"core/redundant-internal",
	"core/assignees-without-people",
	"core/proposer-absent",
	"core/unknown-proposer",
	"core/unknown-category",
	"core/majority-not-evaluable",
	"core/majority-placeholder-not-allowed",
	"core/guest-vote",
	"core/vote-unknown-name",
	"core/reminder-relative",
	"core/reminder-in-past",
	"core/unknown-id",
	"core/status-reopened",
	"core/id-body-changed",
];

/** The bare flags that core knows. Any other flag in an attribute block is a possible typo. */
export const KNOWN_FLAGS: readonly string[] = ["internal"];

/** A position of a node of the tree. */
type Position = NonNullable<MdastNode["position"]>;

/** A node of the tree as the engine reads it: its type, position and children. */
interface Located {
	readonly type: string;
	readonly position?: Position;
	readonly children?: Located[];
	readonly [key: string]: unknown;
}

/** The state of one lint run. */
interface Run {
	readonly text: string;
	/** The protocol's front matter, empty when it has none or it cannot be read. */
	readonly frontMatter: Readonly<Record<string, unknown>>;
	readonly options: LintOptions;
	readonly out: Diagnostic[];
}

/**
 * The position of a node. The parser gives every node one, and a block's nodes keep theirs when
 * they are moved into the whole text (`blockNodes`).
 */
function positionOf(node: Located): Position {
	return node.position as Position;
}

/** The position of a node as a diagnostic anchor. */
function anchorOf(position: Position) {
	return {
		startLine: position.start.line,
		endLine: position.end.line,
		offsets: {
			start: position.start.offset as number,
			end: position.end.offset as number,
		},
	};
}

/**
 * Reports a core rule at a position, with the level and message of its catalogue entry. Every ID
 * the engine emits is in the catalogue (the tests name each one).
 */
function emit(
	run: Run,
	ruleId: string,
	position: Position,
	inputs: Record<string, unknown> = {},
): void {
	const rule = coreRule(ruleId) as CoreRule;
	run.out.push({
		ruleId,
		level: rule.level,
		anchor: anchorOf(position),
		message: { key: rule.message, inputs },
	});
}

/** The item rules' findings, each at its node. */
function reportTo(run: Run): Report {
	return (ruleId, node, inputs) =>
		emit(run, ruleId, positionOf(node as unknown as Located), inputs);
}

/** The position of the document's first character: where a missing front matter is reported. */
const DOCUMENT_START: Position = {
	start: { line: 1, column: 1, offset: 0 },
	end: { line: 1, column: 1, offset: 0 },
};

/** Calls `visit` on a node and on every node below it, in document order. */
function walk(node: Located, visit: (node: Located) => void): void {
	visit(node);
	for (const child of node.children ?? []) {
		walk(child, visit);
	}
}

/**
 * Whether another protocol of the type the reader may read has this date and time: their order is then unclear.
 * The comparison is on the text the front matter writes, so `2027-01-05 18:00` matches `2027-01-05 18:00` only.
 */
function isSharedDate(context: LintContext, date: unknown): boolean {
	if (typeof date !== "string") return false;
	const written = date.trim();
	return (context.sameDate ?? []).some((other) => other.date === written);
}

/** The front matter of block 0: the protocol's own, read with its type's schema when there is one. */
function checkProtocolFrontMatter(run: Run, nodes: readonly Located[]): void {
	const yaml = nodes.find((node) => node.type === "yaml");
	if (yaml === undefined) {
		emit(run, "core/date-missing", DOCUMENT_START);
		return;
	}
	const position = positionOf(yaml);
	const front = readFrontMatter(String(yaml.value));
	if (front.error !== undefined) {
		emit(run, "core/schema-invalid", position, { issues: front.error });
		return;
	}
	const data = front.data as Record<string, unknown>;
	if (data.date === undefined || data.date === null) {
		emit(run, "core/date-missing", position);
	} else if (isSharedDate(run.options.context, data.date)) {
		emit(run, "core/date-ambiguous", position);
	}
	const { meetingType, claims = [], schema } = run.options;
	const compiled =
		schema ??
		(meetingType === undefined
			? undefined
			: effectiveSchema(meetingType, claims));
	if (compiled === undefined) {
		return;
	}
	const check = validateFrontMatter(compiled, front.data);
	if (!check.ok) {
		emit(run, "core/schema-invalid", position, {
			issues: check.issues.join("; "),
			fields: check.fields,
		});
	}
	if (meetingType === undefined) {
		return;
	}
	for (const key of unclaimedKeys(front.data, meetingType, claims)) {
		emit(run, "core/unknown-key", position, { key });
	}
}

/** A block node: its front matter against its type's schema, its body, and its raw-body lint. */
function checkBlockNode(
	run: Run,
	block: BlockNode,
	registration: Registration,
): void {
	const { contribution } = registration;
	const position = positionOf(block as unknown as Located);
	if (block.frontMatter.error !== undefined) {
		emit(run, "core/schema-invalid", position, {
			issues: block.frontMatter.error,
		});
	} else {
		// The registry requires a schema for every block type (`checkOwn`).
		const check = validateFrontMatter(
			contribution.schema as GenericSchema,
			block.frontMatter.data,
		);
		if (!check.ok) {
			emit(run, "core/schema-invalid", position, {
				issues: check.issues.join("; "),
				fields: check.fields,
			});
		}
	}
	if (
		startsScope(block as unknown as Marked) &&
		publicTitleOf(block as unknown as Marked) === undefined
	) {
		emit(run, "core/internal-title", position);
	}
	// A block with a Markdown body always has children, empty or not (`blockFrom`).
	if (
		contribution.body === "none" &&
		(block.children as unknown[]).length > 0
	) {
		emit(run, "core/body-not-allowed", position);
	}
	run.out.push(
		...lintRawBody(block, registration, run.text, run.options.context),
	);
}

/**
 * One agenda block's checks: block 0 reads the protocol's front matter, and each top-level node is
 * checked for its block type. Every node below is checked for the diagnostics the parser attached,
 * unknown flags and missing image alternatives, and the nesting rules are checked over the block.
 */
function checkBlock(run: Run, nodes: readonly Located[], first: boolean): void {
	if (first) {
		checkProtocolFrontMatter(run, nodes);
	}
	for (const node of nodes) {
		if (
			node.type === "code" &&
			typeof node.lang === "string" &&
			run.options.registry.blockFor(node.lang) === undefined
		) {
			emit(run, "core/unknown-block", positionOf(node), { lang: node.lang });
		}
		if (node.type === "block") {
			// The parser makes a block node only for a registered name, from the same registry.
			const registration = run.options.registry.blockFor(
				(node as unknown as BlockNode).lang,
			) as Registration;
			checkBlockNode(run, node as unknown as BlockNode, registration);
			if (run.options.context.motions !== undefined) {
				checkMotion(
					node as unknown as Located,
					registration,
					run.options.context.motions,
					run.frontMatter,
					reportTo(run),
				);
			}
		}
	}
	for (const node of nodes) {
		walk(node, (current) => {
			checkInline(run, current);
			checkItem(current, run.options, reportTo(run));
		});
	}
	// Agenda blocks never nest into each other, so the walk over one block's nodes sees every ancestor.
	for (const violation of nestingViolations(nodes, run.options.registry)) {
		emit(
			run,
			"core/nesting",
			positionOf(violation.node as unknown as Located),
			{ inner: violation.inner, outer: violation.outer },
		);
	}
	const span =
		nodes.length === 0
			? { start: 0, end: 0 }
			: {
					start: positionOf(nodes[0] as Located).start.offset as number,
					end: positionOf(nodes[nodes.length - 1] as Located).end
						.offset as number,
				};
	pluginRules(
		run,
		{ type: "root", children: nodes } as unknown as ProtocolTree,
		"block",
		span,
	);
}

/** The plugins' lint rules of one scope, when the run has the protocol context they read (§4.9). */
function pluginRules(
	run: Run,
	tree: ProtocolTree,
	scope: RuleScope,
	span: { start: number; end: number },
): void {
	const { rules, registry, context } = run.options;
	if (rules === undefined) {
		return;
	}
	run.out.push(
		...runPluginRules({
			registrations: registry.registrations,
			scope,
			tree,
			text: run.text,
			span,
			locale: context.locale,
			timeZone: context.timeZone,
			directory: context.directory,
			...(context.motions === undefined ? {} : { motions: context.motions }),
			rules,
		}),
	);
}

/**
 * The checks of one line or node that needs no other node: parser diagnostics, flags, titles and
 * alternatives. A list item, a heading or a nested `internal` fence is checked for its trailing block.
 */
/**
 * `core/unresolved-mention` and `core/archived-reference`: a mention names a handle of the directory.
 * Handles are unique and match case-insensitively, so one entry matches at most; a mention of an
 * archived entry is reported as a reference (info), and one with an active entry is fine.
 */
function checkMention(run: Run, node: Located): void {
	const name = String(node.name).toLowerCase();
	const matches = run.options.context.directory.filter(
		(entry) => entry.name.toLowerCase() === name,
	);
	if (matches.length === 0) {
		emit(run, "core/unresolved-mention", positionOf(node));
	} else if (matches.every((entry) => entry.archived === true)) {
		emit(run, "core/archived-reference", positionOf(node));
	}
}

function checkInline(run: Run, node: Located): void {
	if (node.type === "mention") {
		checkMention(run, node);
	}
	if (node.type === "listItem" || node.type === "heading") {
		const line = node as unknown as Marked;
		for (const diagnostic of line.diagnostics ?? []) {
			emit(run, diagnostic.ruleId, positionOf(node), diagnostic.message.inputs);
		}
		for (const flag of line.attributes?.flags ?? []) {
			if (!KNOWN_FLAGS.includes(flag)) {
				emit(run, "core/unknown-flag", positionOf(node), { flag });
			}
		}
		checkTitleAttribute(run, line, positionOf(node));
	}
	if (node.type === "code" || node.type === "listItem") {
		const scoped = node as unknown as Marked;
		if (startsScope(scoped) && publicTitleOf(scoped) === undefined) {
			emit(run, "core/internal-title", positionOf(node));
		}
	}
	if (node.type === "image" || node.type === "imageReference") {
		if (missingAlt(node.alt as string | null | undefined)) {
			emit(run, "core/image-alt", positionOf(node));
		}
	}
	if (node.type === "html" && !isSuppressionNode(node as unknown as Loose)) {
		for (const image of rawImages(node.value as string)) {
			if (missingAlt(image.alt)) {
				emit(run, "core/image-alt", positionOf(node));
			}
		}
	}
}

/** A `title` attribute of a line must be a public title (plain text, at most 200 characters, one line). */
function checkTitleAttribute(run: Run, line: Marked, position: Position): void {
	const title = line.attributes?.values.title;
	if (title === undefined) {
		return;
	}
	const result = v.safeParse(titleSchema, title);
	if (!result.success) {
		emit(run, "core/schema-invalid", position, {
			issues: result.issues.map((issue) => issue.message).join("; "),
		});
	}
}

/** The checks on the combined tree: a duplicate ID is reported at each use after the first, and a redundant internal marker. */
function checkDocument(run: Run, document: Root): void {
	pluginRules(run, document as unknown as ProtocolTree, "document", {
		start: 0,
		end: run.text.length,
	});
	for (const finding of imageFindings(
		document,
		run.options.context.attachments,
	)) {
		emit(run, finding.ruleId, positionOf(finding.node as unknown as Located));
	}
	for (const node of redundantMarkers(document)) {
		emit(
			run,
			"core/redundant-internal",
			positionOf(node as unknown as Located),
		);
	}
	const seen = new Set<string>();
	const use = (id: string, node: Located) => {
		if (seen.has(id)) {
			emit(run, "core/duplicate-id", positionOf(node), { id });
		}
		seen.add(id);
	};
	const root: Located = {
		type: "root",
		children: document.children as unknown as Located[],
	};
	const items: Item[] = [];
	const references: Located[] = [];
	walk(root, (node) => {
		const item = itemOf(node, run.options);
		if (item !== undefined) {
			items.push(item);
		}
		if (node.type === "wikiLink") {
			references.push(node);
		}
		if (node.type === "listItem") {
			const item = node as unknown as { attributes?: { id?: string } };
			if (item.attributes?.id !== undefined) {
				use(item.attributes.id, node);
			}
		}
		if (node.type === "block") {
			const data = (node as unknown as BlockNode).frontMatter.data as Record<
				string,
				unknown
			>;
			if (typeof data.id === "string") {
				use(data.id, node);
			}
		}
	});
	checkIds(items, references, run.options, reportTo(run));
}

/** Compares two strings by code unit, so the order never depends on the locale. */
function compareText(a: string, b: string): number {
	if (a === b) {
		return 0;
	}
	return a < b ? -1 : 1;
}

/** Sorts by position, then by end, rule ID and message key, so the order never depends on scheduling. */
function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
	return diagnostics.sort(
		(a, b) =>
			a.anchor.offsets.start - b.anchor.offsets.start ||
			a.anchor.offsets.end - b.anchor.offsets.end ||
			compareText(a.ruleId, b.ruleId) ||
			compareText(a.message.key, b.message.key),
	);
}

/**
 * The rules that suppressions may name: core's catalogue, the rules of the enabled plugins (from the
 * registry) and the bundled ones (`bundledRules`, which include disabled plugins).
 */
function ruleIndexOf(options: LintOptions) {
	return buildRuleIndex([
		...CORE_RULES,
		...options.registry.registrations.flatMap(
			(registration) => registration.contribution.lintRules ?? [],
		),
		...(options.bundledRules ?? []),
	]);
}

/** Runs the block checks on each block, the document checks on the combined tree, then the suppression pass. */
function lintBlocks(
	text: string,
	blocks: readonly (readonly Located[])[],
	document: Root,
	options: LintOptions,
): Diagnostic[] {
	const yaml = (document.children as unknown as Located[]).find(
		(node) => node.type === "yaml",
	);
	const front = yaml && readFrontMatter(String(yaml.value));
	const run: Run = {
		text,
		frontMatter: (front?.error === undefined
			? (front?.data ?? {})
			: {}) as Record<string, unknown>,
		options,
		out: [],
	};
	blocks.forEach((nodes, index) => checkBlock(run, nodes, index === 0));
	checkDocument(run, document);
	return sortDiagnostics(
		applySuppressions(run.out, {
			document,
			text,
			rules: ruleIndexOf(options),
		}),
	);
}

/**
 * Lints a full parse (`parse` of `text`). Its top-level nodes are grouped into agenda blocks by the
 * splitter's starts, so block-scope rules run once per block exactly as on the split path.
 */
export function lintRoot(
	root: Root,
	text: string,
	options: LintOptions,
): Diagnostic[] {
	const starts = splitStarts(text);
	const blocks: Located[][] = starts.map(() => []);
	for (const node of root.children as unknown as Located[]) {
		const offset = positionOf(node).start.offset as number;
		const index = starts.findLastIndex((start) => start <= offset);
		(blocks[index] as Located[]).push(node);
	}
	return lintBlocks(text, blocks, root, options);
}

/** Lints a split parse (`parseBlocks`, then `combine`): block by block, then the combined tree. */
export function lintCombined(
	combined: CombinedTree,
	options: LintOptions,
): Diagnostic[] {
	const blocks = combined.blocks.map((block) => blockNodes(block) as Located[]);
	return lintBlocks(combined.text, blocks, toRoot(combined), options);
}
