/*
 * Structured edits and the ID assignment pass.
 *
 * Every structured edit is one minimal text patch (ADR 0004): the edit runs on the parsed tree, the
 * tree is serialised with the text it came from (so untouched regions stay byte for byte), and the
 * difference is written into the Yjs text in one transaction with the edit's origin.
 *
 * The ID pass gives every node without an identifier a new one through its owner's `identity.assign`
 * and writes it back as a system edit (ADR 0047). It is asynchronous, because `assign` may use the
 * database, and the text may change while the IDs are allocated: each round collects the nodes again,
 * and an ID is written only into the node it was asked for, as the text is at the moment of the write.
 *
 * Pure apart from the Yjs text it is given: no I/O of its own, no `Date`, no globals.
 */
import type { Context, Identity, SaveContext } from "@tingbok/plugin-sdk";
import type { Doc, Node as SharedText } from "@y/y";
import type { Root } from "mdast";
import { Document, isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import type { FrontMatter } from "./fences.ts";
import {
	type NestingNode,
	newViolation,
	NestingRefusedError,
	nestingViolations,
} from "./nesting.ts";
import { parse } from "./parse.ts";
import type { SyntaxRegistry } from "./registry.ts";
import { serialize } from "./serialize.ts";

/** A structured edit: it changes the tree in place, or returns the tree it made. */
export type Edit = (tree: Root) => Root | void;

/** One contiguous replacement of a text: `deleteCount` characters at `start`, then `insert`. */
export interface Patch {
	readonly start: number;
	readonly deleteCount: number;
	readonly insert: string;
}

/** Whether a UTF-16 code unit starts a surrogate pair. */
function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

/** Whether a UTF-16 code unit ends a surrogate pair. */
function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * The smallest replacement that turns `before` into `after`: the common prefix and suffix are
 * trimmed, and the rest is one replacement. The trimmed boundaries never split a surrogate pair.
 * `undefined` when the texts are equal.
 */
export function minimalPatch(before: string, after: string): Patch | undefined {
	if (before === after) {
		return undefined;
	}
	const limit = Math.min(before.length, after.length);
	let prefix = 0;
	while (prefix < limit && before[prefix] === after[prefix]) {
		prefix += 1;
	}
	if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) {
		prefix -= 1;
	}
	let suffix = 0;
	while (
		suffix < limit - prefix &&
		before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
	) {
		suffix += 1;
	}
	if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) {
		suffix -= 1;
	}
	return {
		start: prefix,
		deleteCount: before.length - prefix - suffix,
		insert: after.slice(prefix, after.length - suffix),
	};
}

/**
 * The text a structured edit makes of `before`: the text is parsed, the edit runs on the tree, and the tree is
 * serialised (regions the edit did not touch are copied). An edit that would create a nesting violation throws
 * `NestingRefusedError`.
 *
 * The edit marks every node it changes, and their ancestors, with `markRewritten`: they are written
 * canonically, and their position still locates the untouched text around them.
 */
export function editedText(
	before: string,
	edit: Edit,
	registry: SyntaxRegistry,
): string {
	const tree = parse(before, registry.parseOptions);
	const violationsBefore = nestingViolations(
		tree.children as unknown as NestingNode[],
		registry,
	);
	const result = edit(tree) ?? tree;
	// An edit may not create a nesting violation; one the text already had is not its doing.
	const refused = newViolation(
		violationsBefore,
		nestingViolations(result.children as unknown as NestingNode[], registry),
	);
	if (refused !== undefined) {
		throw new NestingRefusedError(refused.inner, refused.outer);
	}
	return serialize(result, registry, { source: before });
}

/**
 * Applies a structured edit to a Yjs text (see `editedText`): the minimal difference is written in one
 * transaction with `origin`. Nothing is written when the text does not change or the edit is refused.
 */
export function applyStructuredEdit(
	ytext: SharedText,
	edit: Edit,
	origin: unknown,
	registry: SyntaxRegistry,
): void {
	replaceText(ytext, editedText(ytext.toString(), edit, registry), origin);
}

/** Writes the minimal difference to `after` into a Yjs text, in one transaction with `origin`. */
export function replaceText(
	ytext: SharedText,
	after: string,
	origin: unknown,
): void {
	const patch = minimalPatch(ytext.toString(), after);
	if (patch === undefined) {
		return;
	}
	const write = () => {
		if (patch.deleteCount > 0) {
			ytext.delete(patch.start, patch.deleteCount);
		}
		if (patch.insert !== "") {
			ytext.insert(patch.start, patch.insert);
		}
	};
	// A protocol's text always belongs to its document; a detached text cannot hold one.
	(ytext.doc as Doc).transact(write, origin);
}

/**
 * Marks nodes as changed by an edit: they are written canonically, and their source position is kept
 * for the blank text around them (the serializer never copies a rewritten node).
 */
export function markRewritten(nodes: readonly object[]): void {
	for (const node of nodes) {
		(node as { rewritten?: boolean }).rewritten = true;
	}
}

/** How the pass asks for an ID: `live` runs on every index, `compile` only on a compile. */
export type IdMode = "live" | "compile";

/** What the pass gives `identity.assign` on top of the save context: the node it is asked for. */
export interface IdentityContext extends SaveContext {
	readonly namespace: string;
	readonly kind: "block" | "taskline" | "entry";
	/** The block's `lang`, for a block. */
	readonly lang?: string;
	/** The front-matter key of the list, for an entry. */
	readonly key?: string;
	/** The entry's data, for an entry (a person entry and a guest entry differ in it). */
	readonly entry?: Readonly<Record<string, unknown>>;
}

/** The options of the pass: the mode, and the save context it extends (the protocol and the context). */
export interface IdPassOptions {
	readonly mode: IdMode;
	readonly protocolId: string;
	readonly context: Context;
}

/** A node that may be given an ID, with the owner that answers for it and how to write the ID. */
interface Candidate {
	readonly namespace: string;
	readonly identity: Identity;
	readonly detail: Pick<IdentityContext, "kind" | "lang" | "key" | "entry">;
	/** What the node is, for matching the owner's answer to the node after the allocation. */
	readonly signature: string;
	/** The nodes the write marks as rewritten: the node and its ancestors. */
	readonly path: readonly object[];
	write(id: string): void;
}

/** A candidate with its key: the namespace, its signature and the occurrence among equals. */
interface Target extends Candidate {
	readonly key: string;
}

/** The owner of a namespace: the registration that declares it, not one that attaches to it. */
function ownerOf(
	registry: SyntaxRegistry,
	namespace: string,
): Identity | undefined {
	return registry.registrations
		.map((registration) => registration.contribution.identity)
		.find(
			(identity) =>
				identity !== undefined &&
				identity.namespace === namespace &&
				identity.attach === undefined,
		);
}

/** Whether the pass runs a namespace in this mode: compile-activated namespaces only on a compile. */
function activeIn(identity: Identity, mode: IdMode): boolean {
	return identity.activation !== "compile" || mode === "compile";
}

/** A front-matter binding: the list key (`attendees` in `attendees[*]`) and the owner of its IDs. */
interface Binding {
	readonly key: string;
	readonly namespace: string;
	readonly identity: Identity;
}

/** A binding for a path of the form `key[*]`; any other path binds nothing. */
function bindingOf(
	path: string,
	namespace: string,
	identity: Identity,
): Binding[] {
	const match = /^([^[\]]+)\[\*\]$/.exec(path);
	return match === null
		? []
		: [{ key: match[1] as string, namespace, identity }];
}

/** The bindings of namespaces to front-matter list entries, own and attached. */
function frontMatterBindings(registry: SyntaxRegistry): Binding[] {
	const bindings: Binding[] = [];
	for (const registration of registry.registrations) {
		const identity = registration.contribution.identity;
		if (identity === undefined) {
			continue;
		}
		if (identity.at !== undefined) {
			bindings.push(
				...bindingOf(identity.at.frontmatter, identity.namespace, identity),
			);
		}
		if (identity.attach !== undefined) {
			// The registry rejects an attachment to a namespace that no contribution declares.
			const owner = ownerOf(registry, identity.attach.namespace) as Identity;
			bindings.push(
				...bindingOf(
					identity.attach.at.frontmatter,
					identity.attach.namespace,
					owner,
				),
			);
		}
	}
	return bindings;
}

/** The registered owner of task lines: the namespace whose identity sets `taskLines`. */
function taskLineOwner(registry: SyntaxRegistry): Identity | undefined {
	return registry.registrations
		.map((registration) => registration.contribution.identity)
		.find((identity) => identity?.taskLines === true);
}

/** A node as the pass reads it: any node of the tree, with the fields the pass uses. */
interface Node {
	type: string;
	value?: string;
	children?: Node[];
	status?: string;
	attributes?: { id?: string; values: Record<string, string>; flags: string[] };
	rewritten?: boolean;
}

/** A block whose own namespace gives its ID in the front matter's `id` key. */
interface BlockNode extends Node {
	lang: string;
	frontMatter: FrontMatter;
}

function addBlockCandidate(
	block: BlockNode,
	registry: SyntaxRegistry,
	mode: IdMode,
	candidates: Candidate[],
): void {
	const identity = registry.blockFor(block.lang)?.contribution.identity;
	if (
		identity === undefined ||
		identity.at !== undefined ||
		identity.attach !== undefined ||
		!activeIn(identity, mode) ||
		block.frontMatter.error !== undefined ||
		(block.frontMatter.data as Record<string, unknown>).id !== undefined
	) {
		return;
	}
	candidates.push({
		namespace: identity.namespace,
		identity,
		detail: { kind: "block", lang: block.lang },
		signature: JSON.stringify({
			lang: block.lang,
			data: block.frontMatter.data,
		}),
		path: [block],
		write(id) {
			const document = block.frontMatter.document ?? new Document({});
			document.set("id", id);
			block.frontMatter = {
				...block.frontMatter,
				document,
				data: { ...(block.frontMatter.data as object), id },
			};
			markRewritten([block]);
		},
	});
}

/**
 * The entries of the front matter's bound lists that have no `id`. The YAML of the front matter is
 * read once per node, so that every candidate of the node writes into the same document.
 */
function addEntryCandidates(
	node: Node,
	bindings: readonly Binding[],
	mode: IdMode,
	candidates: Candidate[],
): void {
	const document = parseDocument(node.value as string);
	if (document.errors.length > 0) {
		return;
	}
	for (const binding of bindings) {
		if (!activeIn(binding.identity, mode)) {
			continue;
		}
		const list = document.get(binding.key);
		if (!isSeq(list)) {
			continue;
		}
		for (const item of list.items) {
			if (!isMap(item) || item.has("id")) {
				continue;
			}
			const map = item as YAMLMap;
			const entry = map.toJS(document) as Record<string, unknown>;
			candidates.push({
				namespace: binding.namespace,
				identity: binding.identity,
				detail: { kind: "entry", key: binding.key, entry },
				signature: JSON.stringify({ key: binding.key, entry }),
				path: [node],
				write(id) {
					map.set("id", id);
					node.value = document.toString();
					markRewritten([node]);
				},
			});
		}
	}
}

/** The text of a node and its children, for the signature of a task line. */
function plainText(node: Node): string {
	return node.value ?? (node.children ?? []).map(plainText).join("");
}

/** Adds a candidate for every task line without an `{#id}`, with its ancestors for the write. */
function addTaskCandidates(
	nodes: readonly Node[],
	ancestors: readonly object[],
	owner: Identity,
	candidates: Candidate[],
): void {
	for (const node of nodes) {
		const path = [...ancestors, node];
		if (
			node.type === "listItem" &&
			node.status !== undefined &&
			node.attributes?.id === undefined
		) {
			candidates.push({
				namespace: owner.namespace,
				identity: owner,
				detail: { kind: "taskline" },
				signature: JSON.stringify({ text: plainText(node) }),
				path,
				write(id) {
					node.attributes = {
						id,
						values: { ...node.attributes?.values },
						flags: [...(node.attributes?.flags ?? [])],
					};
					markRewritten(path);
				},
			});
		}
		if (node.children !== undefined) {
			addTaskCandidates(node.children, path, owner, candidates);
		}
	}
}

/**
 * The candidates of a tree that need an ID in this mode, each with its key: the namespace, the
 * signature and the occurrence among the candidates with the same namespace and signature. A key
 * names the same node in two parses of the same text, and an owner answers equal nodes alike.
 */
function targetsOf(
	tree: Root,
	registry: SyntaxRegistry,
	mode: IdMode,
): Target[] {
	const candidates: Candidate[] = [];
	const taskOwner = taskLineOwner(registry);
	const bindings = frontMatterBindings(registry);
	for (const node of tree.children as unknown as Node[]) {
		if (node.type === "block") {
			addBlockCandidate(node as BlockNode, registry, mode, candidates);
		} else if (node.type === "yaml") {
			addEntryCandidates(node, bindings, mode, candidates);
		}
	}
	if (taskOwner !== undefined && activeIn(taskOwner, mode)) {
		addTaskCandidates(
			tree.children as unknown as Node[],
			[],
			taskOwner,
			candidates,
		);
	}
	const occurrences = new Map<string, number>();
	return candidates.map((candidate) => {
		const stem = `${candidate.namespace}\u0000${candidate.signature}`;
		const occurrence = occurrences.get(stem) ?? 0;
		occurrences.set(stem, occurrence + 1);
		return { ...candidate, key: `${stem}\u0000${occurrence}` };
	});
}

/** The context an owner's `assign` receives for one target. */
function contextOf(options: IdPassOptions, target: Target): IdentityContext {
	return {
		...options.context,
		protocolId: options.protocolId,
		namespace: target.namespace,
		...target.detail,
	};
}

/**
 * The origin of a system edit (ID assignment, automatic status). A session's undo manager does not
 * track it, so no user can undo a system edit, and the system's edits never revert a user's undo.
 */
export const SYSTEM_ORIGIN = { system: "tingbok.system" } as const;

/**
 * The ID assignment pass over a Yjs text. Each round asks the owners of the nodes that need an ID
 * for one, and writes each ID (as one system edit with `SYSTEM_ORIGIN`) into the node it was asked
 * for. A node the text no longer has, or whose owner gave no ID, is skipped; an ID that finds no
 * node is dropped, which leaves a gap in the sequence. A round that writes nothing ends the pass, so
 * every round makes progress. Returns the number of IDs written.
 */
export async function assignIds(
	ytext: SharedText,
	registry: SyntaxRegistry,
	options: IdPassOptions,
): Promise<number> {
	let written = 0;
	for (;;) {
		const targets = targetsOf(
			parse(ytext.toString(), registry.parseOptions),
			registry,
			options.mode,
		);
		const ids = new Map<string, string>();
		for (const target of targets) {
			const id = await target.identity.assign(contextOf(options, target));
			if (id !== undefined) {
				ids.set(target.key, id);
			}
		}
		if (ids.size === 0) {
			return written;
		}
		let roundWritten = 0;
		applyStructuredEdit(
			ytext,
			(tree) => {
				for (const target of targetsOf(tree, registry, options.mode)) {
					const id = ids.get(target.key);
					if (id !== undefined) {
						target.write(id);
						ids.delete(target.key);
						roundWritten += 1;
					}
				}
			},
			SYSTEM_ORIGIN,
			registry,
		);
		if (roundWritten === 0) {
			return written;
		}
		written += roundWritten;
	}
}
