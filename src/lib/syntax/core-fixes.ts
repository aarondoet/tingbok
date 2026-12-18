/*
 * The core quick fixes: the fixes that the catalogue's rules offer for their own diagnostics. Each is
 * pure: it reads the diagnostic, the tree and the context (the vocabulary and the lint data), and its
 * `apply` changes the tree it is given. Every node that a change touches, and each of its ancestors,
 * is marked with `markRewritten`, so the serializer writes it canonically and copies the rest.
 *
 * A fix whose node is no longer in the tree throws; the host reports that as a failed fix and writes
 * nothing. Labels are message references (`{ key, inputs }`), rendered in the reader's locale.
 */
import type {
	DateFieldKind,
	Diagnostic,
	ProtocolTree,
	QuickFix,
	QuickFixContext,
	QuickFixLabel,
	QuickFixVocabulary,
} from "@tingbok/plugin-sdk";
import { type Document, type Scalar, type YAMLMap } from "yaml";
import { Temporal } from "#lib/time/temporal.ts";
import { markRewritten } from "./edit.ts";
import { resolveDate } from "./expand.ts";
import { type AttachmentEntry, EMBEDDABLE_IMAGE_TYPES } from "./images.ts";
import { INTERNAL_LANG, type Marked, startsScope } from "./internal.ts";
import type { QuickFixProvider } from "./quickfix.ts";
import { suggestReplacements } from "./suggest.ts";

/** A node of the tree as the fixes read it. */
interface Node {
	type: string;
	lang?: string;
	status?: string;
	url?: string;
	value?: string;
	name?: string;
	access?: string;
	frontMatter?: { document?: Document; error?: string };
	attributes?: { flags: string[]; values: Record<string, string> };
	position?: { start: { offset: number }; end: { offset: number } };
	children?: Node[];
	[key: string]: unknown;
}

/** The most candidates a "Replace with …" fix offers. */
const MAX_CANDIDATES = 5;

/** A message reference: the key and its inputs, rendered by the reader's locale. */
function message(key: string, inputs: Record<string, unknown>): QuickFixLabel {
	return { key, inputs };
}

/** "Replace with <value>". */
function replaceWith(value: string): QuickFixLabel {
	return message("quick_fix_replace_with", { value });
}

/** "Rename to <value>". */
function renameTo(value: string): QuickFixLabel {
	return message("quick_fix_rename_to", { value });
}

/** The root of a tree, as a node: a placement among the root's children uses it. */
function rootOf(tree: ProtocolTree): Node {
	return tree as unknown as Node;
}

/** The last node of a path: the node itself. */
function last(path: readonly Node[]): Node {
	return path[path.length - 1] as Node;
}

/**
 * The path to the innermost node that starts at an offset, with its ancestors (outermost first).
 * Empty when no node starts there. A list and its first item start at the same offset: the item is
 * the innermost, and so the one the diagnostic means.
 */
export function locate(nodes: readonly Node[], offset: number): Node[] {
	let best: Node[] = [];
	const visit = (siblings: readonly Node[], path: Node[]): void => {
		for (const node of siblings) {
			const here = [...path, node];
			if (
				(node.position as NonNullable<Node["position"]>).start.offset === offset
			) {
				best = here;
			}
			visit(node.children ?? [], here);
		}
	};
	visit(nodes, []);
	return best;
}

/** The path to the node a diagnostic anchors on. Throws when the tree no longer has that node. */
function targetOf(tree: ProtocolTree, diagnostic: Diagnostic): Node[] {
	const path = locate(
		rootOf(tree).children as Node[],
		diagnostic.anchor.offsets.start,
	);
	if (path.length === 0) {
		throw new Error("the node of the diagnostic is not in the tree");
	}
	return path;
}

/** The kinds of an ancestor node, read from the vocabulary (the kinds the nesting rules use). */
function kindsOf(node: Node, vocabulary: QuickFixVocabulary): string[] {
	const kinds: string[] = [];
	if (node.type === "block") {
		kinds.push(vocabulary.kindOfLang[String(node.lang)] as string);
	}
	if (
		(node.type === "heading" || node.type === "listItem") &&
		startsScope(node as unknown as Marked)
	) {
		kinds.push("core/internal");
	}
	if (node.type === "listItem" && typeof node.status === "string") {
		kinds.push(vocabulary.taskLineKind as string);
	}
	return kinds;
}

/** The YAML Document of a block's front matter. */
function documentOf(node: Node): Document {
	return node.frontMatter?.document as Document;
}

/** The text of a field of a block's front matter (`Document.get` gives the plain value); undefined when it is not there. */
function fieldText(value: unknown): string | undefined {
	return value === undefined ? undefined : String(value);
}

/** Renames a key of a block's front matter in its YAML Document, keeping the comments and the other keys. */
function renameBlockKey(document: Document, from: string, to: string): void {
	for (const pair of (document.contents as YAMLMap).items) {
		if (String((pair.key as Scalar).value) === from) {
			pair.key = to;
			return;
		}
	}
}

/** Unquotes a plain YAML scalar as the front matter writes it. */
function unquote(value: string): string {
	return value.replace(/^(["'])(.*)\1$/, "$2");
}

/** The lines of a protocol's front matter text (the value of its YAML node). */
function linesOf(node: Node): string[] {
	return String(node.value).split("\n");
}

/** The text of a top-level field of a protocol's front matter, unquoted; `undefined` when it is not there. */
function protocolField(node: Node, field: string): string | undefined {
	const line = linesOf(node).find((text) => text.startsWith(`${field}:`));
	return line === undefined
		? undefined
		: unquote(line.slice(field.length + 1).trim());
}

/** The current text of a field of a protocol's or a block's front matter. */
function currentValue(node: Node, field: string): string | undefined {
	return node.type === "yaml"
		? protocolField(node, field)
		: fieldText(documentOf(node).get(field));
}

/** The candidate fixes of a value: one per close candidate, best first, at most five. */
function candidatesOf(
	value: string,
	candidates: readonly string[],
	fix: (candidate: string) => QuickFix,
): QuickFix[] {
	return suggestReplacements(value, candidates, { max: MAX_CANDIDATES }).map(
		fix,
	);
}

/** The names of the directory that are not archived. */
function activeNames(ctx: QuickFixContext): string[] {
	return ctx.directory
		.filter((entry) => entry.archived !== true)
		.map((entry) => entry.name);
}

/** `core/unknown-flag`: "Replace with <flag>", the registered bare flags that are close. */
function unknownFlag(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	targetOf(tree, diagnostic);
	const flag = String(diagnostic.message.inputs.flag);
	return candidatesOf(flag, ctx.vocabulary.flags, (candidate) => ({
		id: `replace:${candidate}`,
		label: replaceWith(candidate),
		apply(current: ProtocolTree) {
			const path = targetOf(current, diagnostic);
			const line = last(path);
			const attributes = line.attributes as { flags: string[] };
			attributes.flags = attributes.flags.map((item) =>
				item === flag ? candidate : item,
			);
			markRewritten(path);
		},
	}));
}

/** The keys that are valid where a node stands: the protocol's for its front matter, a block type's for a block. */
function validKeysOf(
	node: Node,
	vocabulary: QuickFixVocabulary,
): readonly string[] {
	if (node.type === "yaml") {
		return vocabulary.keys.protocol;
	}
	return node.type === "block"
		? (vocabulary.keys.blocks[String(node.lang)] as readonly string[])
		: [];
}

/** `core/unknown-key`: "Rename to <key>", from the keys that are valid where the key stands. */
function unknownKey(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	const key = String(diagnostic.message.inputs.key);
	const node = last(targetOf(tree, diagnostic));
	return candidatesOf(key, validKeysOf(node, ctx.vocabulary), (candidate) => ({
		id: `rename:${candidate}`,
		label: renameTo(candidate),
		apply(current: ProtocolTree) {
			const path = targetOf(current, diagnostic);
			const found = last(path);
			if (found.type === "yaml") {
				const lines = linesOf(found);
				const index = lines.findIndex((line) => line.startsWith(`${key}:`));
				lines[index] =
					`${candidate}${(lines[index] as string).slice(key.length)}`;
				found.value = lines.join("\n");
			} else {
				renameBlockKey(documentOf(found), key, candidate);
			}
			markRewritten(path);
		},
	}));
}

/** `core/unknown-block`: "Replace with <block type>", the enabled block names that are close. */
function unknownBlock(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	targetOf(tree, diagnostic);
	const name = String(diagnostic.message.inputs.lang);
	return candidatesOf(name, ctx.vocabulary.blockNames, (candidate) => ({
		id: `replace:${candidate}`,
		label: replaceWith(candidate),
		apply(current: ProtocolTree) {
			const path = targetOf(current, diagnostic);
			last(path).lang = candidate;
			markRewritten(path);
		},
	}));
}

/**
 * `core/image-attachment`: "Replace with <attachment>", the protocol's image attachments that are close
 * to the source. An internal attachment is a candidate only for an image inside an internal part.
 */
function imageAttachment(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	const image = last(targetOf(tree, diagnostic));
	if (image.type !== "image") {
		return [];
	}
	const inInternalPart = image.access === "internal";
	const usable = ctx.attachments.filter(
		(attachment: AttachmentEntry) =>
			EMBEDDABLE_IMAGE_TYPES.includes(attachment.mime) &&
			(attachment.access === "public" || inInternalPart),
	);
	// The image finding carries no inputs: the name is the source the image names.
	return candidatesOf(
		String(image.url),
		usable.map((attachment) => attachment.name),
		(candidate) => ({
			id: `replace:${candidate}`,
			label: replaceWith(candidate),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				last(path).url = candidate;
				markRewritten(path);
			},
		}),
	);
}

/**
 * A relative or locale-dependent date value, resolved at the click into the canonical form of its
 * field: `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` for a field that takes a time. Undefined when the value
 * is not one of the forms, or the field does not take that form.
 */
export function resolveDateValue(
	raw: string,
	kind: "date" | "datetime" | "either",
	ctx: Pick<QuickFixContext, "now" | "timeZone" | "locale">,
): string | undefined {
	const withTime = /^(.+?)\s+(\d{1,2}):(\d{2})$/.exec(raw.trim());
	if (
		(withTime !== null && kind === "date") ||
		(withTime === null && kind === "datetime")
	) {
		return undefined;
	}
	const day = resolveDate(withTime === null ? raw : (withTime[1] as string), {
		locale: ctx.locale,
		timeZone: ctx.timeZone,
		now: ctx.now(),
	});
	if (day === undefined || withTime === null) {
		return day;
	}
	return `${day} ${String(Number(withTime[2])).padStart(2, "0")}:${withTime[3]}`;
}

/**
 * `core/schema-invalid` on a date field: "Replace with <date>" or "Replace with <date and time>", the
 * value resolved at the click. The diagnostic names the failing fields; a field that is not a date
 * field, or whose value is not a relative or locale-dependent date, gets no fix.
 */
function schemaInvalidDates(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	const fields = Array.isArray(diagnostic.message.inputs.fields)
		? (diagnostic.message.inputs.fields as unknown[]).map(String)
		: [];
	const node = last(targetOf(tree, diagnostic));
	const dates =
		node.type === "yaml"
			? ctx.vocabulary.dateFields.protocol
			: (ctx.vocabulary.dateFields.blocks[String(node.lang)] as Readonly<
					Record<string, DateFieldKind>
				>);
	const out: QuickFix[] = [];
	for (const field of fields) {
		const kind = dates[field];
		const raw = kind === undefined ? undefined : currentValue(node, field);
		const value =
			raw === undefined || kind === undefined
				? undefined
				: resolveDateValue(raw, kind, ctx);
		if (kind === undefined || value === undefined) {
			continue;
		}
		out.push({
			id: `resolve:${field}`,
			label: replaceWith(value),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				const found = last(path);
				const resolved = resolveDateValue(
					String(currentValue(found, field)),
					kind,
					ctx,
				);
				if (resolved === undefined) {
					throw new Error("the value no longer resolves");
				}
				if (found.type === "yaml") {
					const lines = linesOf(found);
					const index = lines.findIndex((line) => line.startsWith(`${field}:`));
					lines[index] = `${field}: ${resolved}`;
					found.value = lines.join("\n");
				} else {
					documentOf(found).set(field, resolved);
				}
				markRewritten(path);
			},
		});
	}
	return out;
}

/** The duration that a relative reminder unit adds: `m` minutes, `h` hours, `d` days, `w` weeks. */
const UNITS: Readonly<
	Record<string, (count: number) => Temporal.DurationLike>
> = {
	m: (count) => ({ minutes: count }),
	h: (count) => ({ hours: count }),
	d: (count) => ({ days: count }),
	w: (count) => ({ days: count * 7 }),
};

/**
 * The wall-clock value (`YYYY-MM-DD HH:mm`, in the protocol's zone) of a relative reminder offset
 * (`+<n><unit>`), counted from the draft instant when the protocol has one and from now otherwise.
 * Undefined for any other text.
 */
export function absoluteReminder(
	offset: string,
	ctx: Pick<QuickFixContext, "now" | "timeZone" | "draftedAt">,
): string | undefined {
	const match = /^\+(\d{1,4})([mhdw])$/.exec(offset);
	if (match === null) {
		return undefined;
	}
	const unit = UNITS[match[2] as string] as (
		count: number,
	) => Temporal.DurationLike;
	const base = (ctx.draftedAt ?? ctx.now()).toZonedDateTimeISO(ctx.timeZone);
	return base
		.add(unit(Number(match[1])))
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" })
		.replace("T", " ");
}

/** The `remind` value of a node: a block's front-matter key, or a task line's attribute. */
function remindOf(node: Node): string {
	if (node.type === "listItem") {
		return String(node.attributes?.values.remind);
	}
	return String(currentValue(node, "remind"));
}

/** `core/reminder-relative`: "Replace with <date and time>", the relative offset made absolute. */
function reminderRelative(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	const node = last(targetOf(tree, diagnostic));
	const value = absoluteReminder(remindOf(node), ctx);
	if (value === undefined) {
		return [];
	}
	return [
		{
			id: "absolute",
			label: replaceWith(value),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				const found = last(path);
				const resolved = absoluteReminder(remindOf(found), ctx);
				if (resolved === undefined) {
					throw new Error("the reminder no longer resolves");
				}
				if (found.type === "listItem") {
					const attributes = found.attributes!;
					found.attributes = {
						...attributes,
						values: { ...attributes.values, remind: resolved },
					};
				} else {
					documentOf(found).set("remind", resolved);
				}
				markRewritten(path);
			},
		},
	];
}

/**
 * Where a node moves: its unit (the node, or for a heading scope the root child that holds it) goes
 * after `anchor` among `parent`'s children; first in `parent` when there is no anchor, and in the root
 * when there is no parent.
 */
interface Placement {
	readonly unit: Node;
	readonly anchor?: Node;
	readonly parent: Node | undefined;
	readonly label: string;
}

/**
 * The outermost internal heading above a root child whose scope holds it, as an index of the root's
 * children. A scope runs up to the next heading of the same or a higher level. Undefined when none.
 */
function forbiddingHeadingOf(
	root: readonly Node[],
	unitIndex: number,
	forbidden: ReadonlySet<string>,
	vocabulary: QuickFixVocabulary,
): number | undefined {
	for (let index = 0; index < unitIndex; index += 1) {
		const heading = root[index] as Node;
		if (
			heading.type !== "heading" ||
			!kindsOf(heading, vocabulary).some((kind) => forbidden.has(kind))
		) {
			continue;
		}
		const depth = Number(heading.depth);
		const closed = root
			.slice(index + 1, unitIndex)
			.some((node) => node.type === "heading" && Number(node.depth) <= depth);
		if (!closed) {
			return index;
		}
	}
	return undefined;
}

/**
 * The placement of a nesting fix, or `undefined` when no ancestor forbids the node's kind.
 *
 * An internal H3 or H4 heading whose scope holds the node is the outermost forbidden ancestor: the
 * root child that holds the node moves to just above that heading, so that it leaves the scope. An H2
 * scope is a whole agenda item, and a node moved out of it would enter the next item, so no fix is
 * offered there, since the move would enter the next agenda item.
 *
 * Otherwise the container is the outermost ancestor in the tree that forbids the node. A block is
 * left after its end; a list item (a task line or a flagged item) is left after the whole list, so
 * that no list is split.
 */
function placementOf(
	path: readonly Node[],
	inner: string,
	vocabulary: QuickFixVocabulary,
	root: readonly Node[],
): Placement | undefined {
	const forbidden = new Set(vocabulary.forbiddenAncestors[inner] ?? []);
	const unit = path[0] as Node;
	const headingIndex = forbiddingHeadingOf(
		root,
		root.indexOf(unit),
		forbidden,
		vocabulary,
	);
	if (headingIndex !== undefined) {
		if (Number((root[headingIndex] as Node).depth) <= 2) {
			return undefined;
		}
		return {
			unit,
			anchor: root[headingIndex - 1],
			parent: undefined,
			label: "quick_fix_move_before_section",
		};
	}
	const ancestors = path.slice(0, -1);
	const containerIndex = ancestors.findIndex((node) =>
		kindsOf(node, vocabulary).some((kind) => forbidden.has(kind)),
	);
	if (containerIndex < 0) {
		return undefined;
	}
	const container = ancestors[containerIndex] as Node;
	const node = last(path);
	if (container.type === "listItem") {
		const listIndex = ancestors.findIndex((item) => item.type === "list");
		return {
			unit: node,
			anchor: ancestors[listIndex] as Node,
			parent: ancestors[listIndex - 1],
			label: "quick_fix_move_after_list",
		};
	}
	return {
		unit: node,
		anchor: container,
		parent: ancestors[containerIndex - 1],
		label:
			container.lang === INTERNAL_LANG
				? "quick_fix_move_after_internal"
				: "quick_fix_move_after_block",
	};
}

/**
 * Moves the unit of a diagnostic to its placement. It leaves its parent (a list that is left empty
 * goes too) and is inserted after the placement's anchor. Each node whose children change is
 * rewritten; the moved unit keeps its position, so its text is copied as it was.
 */
function moveNode(
	tree: ProtocolTree,
	diagnostic: Diagnostic,
	ctx: QuickFixContext,
): void {
	const path = targetOf(tree, diagnostic);
	const placement = placementOf(
		path,
		String(diagnostic.message.inputs.inner),
		ctx.vocabulary,
		rootOf(tree).children as Node[],
	);
	if (placement === undefined) {
		throw new Error("the node has no place to move to");
	}
	const { unit } = placement;
	const holders = path.slice(0, path.indexOf(unit));
	const parent = holders.length === 0 ? rootOf(tree) : last(holders);
	const remaining = (parent.children as Node[]).filter(
		(child) => child !== unit,
	);
	parent.children = remaining;
	if (parent.type === "list" && remaining.length === 0) {
		const grand = holders[holders.length - 2] as Node;
		grand.children = (grand.children as Node[]).filter(
			(child) => child !== parent,
		);
		markRewritten([grand]);
	}
	markRewritten(holders);
	const target = placement.parent ?? rootOf(tree);
	const siblings = target.children as Node[];
	const at =
		placement.anchor === undefined ? 0 : siblings.indexOf(placement.anchor) + 1;
	siblings.splice(at, 0, unit);
	target.children = siblings;
	markRewritten([target]);
}

/** `core/nesting`: "Move after <container>" or "Move before the section", the node out of its outermost forbidden ancestor. */
function nestingMove(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	const placement = placementOf(
		targetOf(tree, diagnostic),
		String(diagnostic.message.inputs.inner),
		ctx.vocabulary,
		rootOf(tree).children as Node[],
	);
	if (placement === undefined) {
		return [];
	}
	return [
		{
			id: "move-after-container",
			label: message(placement.label, {}),
			apply(current: ProtocolTree) {
				moveNode(current, diagnostic, ctx);
			},
		},
	];
}

/**
 * `core/unknown-status`: "Replace with [<char>] <status>", one fix per registered status. The line
 * takes the status, and the unknown checkbox at its start is taken away.
 */
function unknownStatus(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	if (last(targetOf(tree, diagnostic)).type !== "listItem") {
		return [];
	}
	const char = String(diagnostic.message.inputs.char);
	return ctx.vocabulary.statuses.map((entry) => ({
		id: `replace:${entry.char}`,
		label: replaceWith(`[${entry.char}] ${entry.status}`),
		apply(current: ProtocolTree) {
			const path = targetOf(current, diagnostic);
			const item = last(path);
			const text = ((item.children as Node[])[0] as Node).children?.[0] as Node;
			const prefix = `[${char}]`;
			if (!String(text.value).startsWith(prefix)) {
				throw new Error("the checkbox is not at the start of the line");
			}
			text.value = String(text.value).slice(prefix.length).replace(/^ /, "");
			item.status = entry.status;
			markRewritten(path);
		},
	}));
}

/**
 * `core/unresolved-mention`: "Replace with @<handle>", the handles of the directory that are close,
 * archived people left out. The mention names the handle without its `@`.
 */
function unresolvedMention(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	if (last(targetOf(tree, diagnostic)).type !== "mention") {
		return [];
	}
	return candidatesOf(
		String(diagnostic.message.inputs.name),
		activeNames(ctx),
		(candidate) => ({
			id: `replace:${candidate}`,
			label: replaceWith(`@${candidate}`),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				const node = last(path);
				node.name = candidate;
				node.value = `@${candidate}`;
				markRewritten(path);
			},
		}),
	);
}

/**
 * A scalar field of a block's front matter, replaced by the close candidates of its value. The
 * diagnostic names the field and the value (`field`, `value`).
 */
function blockFieldValue(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	candidates: readonly string[],
): QuickFix[] {
	targetOf(tree, diagnostic);
	const field = String(diagnostic.message.inputs.field ?? "");
	if (field === "") {
		return [];
	}
	return candidatesOf(
		String(diagnostic.message.inputs.value),
		[...new Set(candidates)],
		(candidate) => ({
			id: `replace:${candidate}`,
			label: replaceWith(candidate),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				const document = documentOf(last(path));
				// A list field (`proposers`) keeps its other entries.
				const list = document.get(field) as
					{ toJSON?: () => unknown } | string | undefined;
				const items = typeof list === "object" ? list.toJSON?.() : undefined;
				const index = Array.isArray(items)
					? items.indexOf(diagnostic.message.inputs.value)
					: -1;
				if (index >= 0) document.setIn([field, index], candidate);
				else document.set(field, candidate);
				markRewritten(path);
			},
		}),
	);
}

/** `core/unknown-category`: "Replace with <category>", from the defined motion categories. */
function unknownCategory(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	return blockFieldValue(diagnostic, tree, ctx.vocabulary.categories);
}

/** `core/unknown-proposer`: "Replace with <name>", attendees first, then the people the directory knows. */
function unknownProposer(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	return blockFieldValue(diagnostic, tree, [
		...ctx.attendees,
		...activeNames(ctx),
		...(ctx.motions?.people ?? [])
			.filter((person) => person.archived !== true)
			.map((person) => person.handle ?? person.name),
	]);
}

/** The lists of names a motion's votes hold, per option. */
const VOTE_OPTIONS = ["for", "against", "abstain"] as const;

/**
 * `core/vote-unknown-name`: "Replace with <name>", from the attendees. Every vote that lists the name changes,
 * since a name may appear under more than one option.
 */
function voteUnknownName(
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	targetOf(tree, diagnostic);
	const value = diagnostic.message.inputs.value;
	return candidatesOf(
		String(value),
		[...new Set(ctx.attendees)],
		(candidate) => ({
			id: `replace:${candidate}`,
			label: replaceWith(candidate),
			apply(current: ProtocolTree) {
				const path = targetOf(current, diagnostic);
				const document = documentOf(last(path));
				for (const option of VOTE_OPTIONS) {
					const list = document.getIn(["votes", option]) as
						{ toJSON?: () => unknown } | undefined;
					const names = list?.toJSON?.();
					if (!Array.isArray(names)) continue;
					names.forEach((name, index) => {
						if (name === value)
							document.setIn(["votes", option, index], candidate);
					});
				}
				markRewritten(path);
			},
		}),
	);
}

/** The provider of each core rule that has fixes, by rule ID. */
export const CORE_QUICK_FIXES: Readonly<Record<string, QuickFixProvider>> = {
	"core/unknown-flag": unknownFlag,
	"core/unknown-key": unknownKey,
	"core/unknown-block": unknownBlock,
	"core/image-attachment": imageAttachment,
	"core/schema-invalid": schemaInvalidDates,
	"core/reminder-relative": reminderRelative,
	"core/nesting": nestingMove,
	"core/unknown-status": unknownStatus,
	"core/unresolved-mention": unresolvedMention,
	"core/unknown-category": unknownCategory,
	"core/unknown-proposer": unknownProposer,
	"core/vote-unknown-name": voteUnknownName,
};
