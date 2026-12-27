/*
 * The pure model of `builtin:todos`: what a protocol's tree says about todos (occurrences and references), and
 * the state of a todo as its occurrences add up to it. No I/O.
 */
import type { NodeAccess, SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import {
	isReminder,
	listOf,
	parseDate,
	STATUSES,
	TODO_ID,
	TODO_LANG,
	type TodoStatus,
} from "./block.ts";

/** The values one occurrence writes itself. What it leaves out, it inherits. Dates are `YYYY-MM-DD`. */
export interface TodoValues {
	status?: TodoStatus;
	start?: string;
	due?: string;
	since?: string;
	/** Handles without `@`, in the written order. */
	assignees?: string[];
	waiting?: string;
	tags?: string[];
	/** The text of the task, as plain text. */
	body?: string;
}

/** A place in a protocol: an occurrence of a todo (a task line or a `todo` fence) or a `[[T-n]]` reference. */
export interface Appearance {
	todoId: string;
	/** The place among the appearances of the protocol, in document order. */
	position: number;
	kind: "occurrence" | "reference";
	access: NodeAccess;
	/** The agenda item it stands under, counted from 0; -1 before the first one. */
	agendaIndex: number;
}

export interface Occurrence extends Appearance {
	kind: "occurrence";
	values: TodoValues;
	/** The one-off reminder of this occurrence; never inherited. */
	remind?: string;
}

export interface ProtocolTodos {
	/** Every occurrence and reference, in document order. */
	appearances: (Appearance | Occurrence)[];
}

/** The state of a todo: its values after inheritance. */
export interface TodoState {
	status: TodoStatus;
	start?: string;
	due?: string;
	since?: string;
	assignees: string[];
	waiting?: string;
	tags: string[];
	body: string;
}

type Node = SyntaxNode & { [key: string]: unknown };

/** Whether a node is a task line: a list item with a status. */
const isTaskLine = (node: Node) =>
	node.type === "listItem" && typeof node.status === "string";

/** The plain text of a node; nested task lines are their own todos and are left out. */
function textOf(node: Node): string {
	if (node.type === "wikiLink") return `[[${String(node.target)}]]`;
	if (node.type === "break") return "\n";
	if (node.type === "html") return "";
	if (node.type === "image") return String(node.alt ?? "");
	if (typeof node.value === "string") return node.value;
	const children = (node.children ?? []) as Node[];
	if (node.type === "list") {
		return children
			.filter((child) => !isTaskLine(child))
			.map((child) => `- ${textOf(child)}`)
			.join("\n");
	}
	const blocks = [
		"root",
		"block",
		"listItem",
		"blockquote",
		"footnoteDefinition",
	];
	return blocks.includes(node.type)
		? children
				.map(textOf)
				.filter((text) => text !== "")
				.join("\n\n")
		: children.map(textOf).join("");
}

/** The `#tag`s of an item's own text. */
function tagsIn(node: Node): string[] {
	if (node.type === "tag") return [String(node.name)];
	return ((node.children ?? []) as Node[])
		.filter((child) => !isTaskLine(child))
		.flatMap(tagsIn);
}

const textValue = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const dateValue = (value: unknown): string | undefined =>
	parseDate(value)?.toString();

/** A list value without `@`, or undefined when it names nothing. */
function listValue(values: readonly string[]): string[] | undefined {
	const list = [
		...new Set(values.map((name) => name.replace(/^[@#]/, ""))),
	].filter(Boolean);
	return list.length === 0 ? undefined : list;
}

/** The values an occurrence writes: `fields` are a fence's front matter or a line's attributes. */
function valuesOf(
	fields: Readonly<Record<string, unknown>>,
	status: unknown,
	content: Node,
): { values: TodoValues; remind?: string } {
	const values: TodoValues = {};
	const put = <K extends keyof TodoValues>(key: K, value: TodoValues[K]) => {
		if (value !== undefined) values[key] = value;
	};
	put(
		"status",
		STATUSES.find((candidate) => candidate === status),
	);
	put("start", dateValue(fields.start));
	put("due", dateValue(fields.due));
	put("since", dateValue(fields.since));
	put("assignees", listValue(listOf(fields.assignees)));
	put("waiting", textValue(fields.waiting));
	put("tags", listValue([...listOf(fields.tags), ...tagsIn(content)]));
	put("body", textValue(textOf(content)));
	const remind = textValue(fields.remind);
	return {
		values,
		...(remind !== undefined && isReminder(remind) ? { remind } : {}),
	};
}

/**
 * The todos of a protocol's tree. Items without an ID are not todos yet: the compile gives them one.
 */
export function todosOf(tree: SyntaxRoot): ProtocolTodos {
	const appearances: (Appearance | Occurrence)[] = [];
	let agendaIndex = -1;

	const add = (
		node: Node,
		todoId: string,
		found: { values: TodoValues; remind?: string } | undefined,
	) => {
		const place = {
			todoId,
			position: appearances.length,
			access: node.access,
			agendaIndex,
		};
		appearances.push(
			found === undefined
				? { ...place, kind: "reference" }
				: { ...place, kind: "occurrence", ...found },
		);
	};

	const visit = (node: Node) => {
		if (node.type === "block" && node.lang === TODO_LANG) {
			const front = node.frontMatter as {
				error?: string;
				data?: Record<string, unknown>;
			};
			const fields = front.error === undefined ? (front.data ?? {}) : {};
			const id = String(fields.id);
			if (TODO_ID.test(id)) {
				const content = { ...node, type: "block" };
				add(node, id, valuesOf(fields, fields.status, content));
			}
		} else if (isTaskLine(node)) {
			const attributes = node.attributes as
				{ id?: string; values: Record<string, string> } | undefined;
			const id = attributes?.id;
			if (id !== undefined && TODO_ID.test(id)) {
				add(node, id, valuesOf(attributes!.values, node.status, node));
			}
		} else if (node.type === "wikiLink") {
			const target = String(node.target).trim();
			if (TODO_ID.test(target)) add(node, target, undefined);
		}
		for (const child of (node.children ?? []) as Node[]) visit(child);
	};

	for (const child of tree.children as Node[]) {
		if (child.type === "heading" && child.depth === 2) agendaIndex += 1;
		visit(child);
	}
	return { appearances };
}

/** The occurrences among the appearances. */
export function occurrencesOf(todos: ProtocolTodos): Occurrence[] {
	return todos.appearances.filter(
		(entry): entry is Occurrence => entry.kind === "occurrence",
	);
}

/**
 * The appearances whose todo was issued by the plugin. An ID is written by the compile only: a typed ID that
 * was never issued refers to no todo, so it creates none and counts for nothing.
 */
export function issuedOnly(
	todos: ProtocolTodos,
	issued: ReadonlySet<string>,
): ProtocolTodos {
	return {
		appearances: todos.appearances.filter((entry) => issued.has(entry.todoId)),
	};
}

/** What an occurrence writes, with the instant each value was first seen in the text. */
export interface WrittenValues {
	values: TodoValues;
	/** Absent for a value that has stood there since before such instants were kept. */
	written?: Partial<Record<keyof TodoValues, string>>;
}

/** What a change outside of the protocols sets. `null` empties a field; the text of a todo is never changed. */
export interface TodoChange {
	status?: TodoStatus;
	assignees?: string[];
	tags?: string[];
	start?: string | null;
	due?: string | null;
	since?: string | null;
	waiting?: string | null;
}

/** A change outside of the protocols and when it was made. */
export interface MadeChange {
	at: string;
	values: TodoChange;
}

/** An instant as the plugin stores and compares it: always with milliseconds, so that the texts sort by time. */
export const instantText = (instant: Temporal.Instant): string =>
	instant.toString({ smallestUnit: "millisecond" });

/**
 * The state of a todo from the values of its occurrences, earliest first: each one overrides what it writes and
 * inherits the rest. A change made outside of the protocols (`changes`, earliest first) counts for each field it
 * sets, unless the value that stands in the text was written after it.
 *
 * What counts is when a value was written, not when the meeting is: a todo that already stands on the agenda of
 * the next meeting as open stays done when somebody ticks it off before.
 */
export function stateOf(
	occurrences: readonly WrittenValues[],
	changes: readonly MadeChange[] = [],
): TodoState {
	const state: Record<string, unknown> = {
		status: "open",
		assignees: [],
		tags: [],
		body: "",
	};
	const written: Record<string, string | undefined> = {};
	for (const occurrence of occurrences) {
		for (const [field, value] of Object.entries(occurrence.values)) {
			state[field] = value;
			written[field] = occurrence.written?.[field as keyof TodoValues];
		}
	}
	for (const change of changes) {
		for (const [field, value] of Object.entries(change.values)) {
			if (change.at <= (written[field] ?? "")) continue;
			if (value === null) delete state[field];
			else state[field] = value;
		}
	}
	return state as unknown as TodoState;
}

/**
 * The instants of an occurrence's values: a value that stood there before keeps its instant, any other one was
 * written `now`.
 */
export function writtenAt(
	values: TodoValues,
	before: WrittenValues | undefined,
	now: string,
): Partial<Record<keyof TodoValues, string>> {
	return Object.fromEntries(
		Object.entries(values).flatMap(([name, value]) => {
			const field = name as keyof TodoValues;
			const same =
				JSON.stringify(before?.values[field]) === JSON.stringify(value);
			const instant = same ? before!.written?.[field] : now;
			return instant === undefined ? [] : [[field, instant]];
		}),
	);
}
