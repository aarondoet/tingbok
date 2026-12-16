/*
 * The core rules about the items of the task-line owner (todos) and about item IDs: the values of a task
 * line, assignees, reminders, a reopened status, an unknown ID and a very different body under one ID.
 *
 * Pure and isomorphic. The task line and the owner's block are the same item: a line's values are its
 * attributes, a block's are its front matter.
 */
import { Temporal } from "#lib/time/temporal.ts";
import { absoluteReminder } from "./core-fixes.ts";
import { validateFrontMatter } from "./fences.ts";
import type { LintOptions } from "./lint.ts";

/** A node as the rules read it. */
interface Located {
	readonly type: string;
	readonly children?: readonly Located[];
	readonly value?: string;
	readonly [key: string]: unknown;
}

/** One finding: the rule, the node it stands at and the message's inputs. */
export type Report = (
	ruleId: string,
	node: Located,
	inputs?: Record<string, unknown>,
) => void;

/** An item of a protocol: a task line, or a block with an ID or of the task-line owner's type. */
export interface Item {
	readonly kind: "taskline" | "block";
	readonly node: Located;
	readonly id?: string;
	/** The status the item names itself; a block that inherits its status has none. */
	readonly status?: string;
	/** The attributes of a line, or the front matter of a block. */
	readonly values: Readonly<Record<string, unknown>>;
	/** Whether the item belongs to the owner of task lines. */
	readonly owned: boolean;
}

/** The attribute that a task line shares with headings and list items, not a field of the item. */
const CORE_ATTRIBUTES = new Set(["title"]);

/** The statuses that close an item: going back from one of them reopens it. */
const CLOSED = new Set(["resolved", "cancelled"]);

/** Below this share of shared words two bodies are very different. */
const SIMILAR = 0.2;

const RELATIVE = /^\+\d{1,4}[mhdw]$/;
const ABSOLUTE = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/;

/** The item a node is, or `undefined`. */
export function itemOf(node: Located, options: LintOptions): Item | undefined {
	const owner = options.registry.taskLineOwner?.contribution;
	if (node.type === "listItem") {
		if (owner === undefined || node.status === undefined) return undefined;
		const attributes = node.attributes as
			{ id?: string; values: Record<string, string> } | undefined;
		return {
			kind: "taskline",
			node,
			...(attributes?.id === undefined ? {} : { id: attributes.id }),
			status: node.status as string,
			values: attributes?.values ?? {},
			owned: true,
		};
	}
	if (node.type !== "block") return undefined;
	const front = node.frontMatter as { error?: string; data?: unknown };
	if (front.error !== undefined) return undefined;
	const values = (front.data ?? {}) as Record<string, unknown>;
	const owned =
		owner !== undefined &&
		options.registry.blockFor(node.lang as string)?.contribution === owner;
	const id = typeof values.id === "string" ? values.id : undefined;
	if (!owned && id === undefined) return undefined;
	return {
		kind: "block",
		node,
		...(id === undefined ? {} : { id }),
		...(typeof values.status === "string" ? { status: values.status } : {}),
		values,
		owned,
	};
}

interface SchemaLike {
	readonly type: string;
	readonly entries?: Readonly<Record<string, SchemaLike>>;
	readonly wrapped?: SchemaLike;
	readonly pipe?: readonly SchemaLike[];
}

function unwrap(schema: SchemaLike): SchemaLike {
	if (schema.wrapped !== undefined) return unwrap(schema.wrapped);
	if (schema.pipe !== undefined) return unwrap(schema.pipe[0] as SchemaLike);
	return schema;
}

/** The names of a comma-separated attribute value. */
export function listValue(value: string): string[] {
	return value
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part !== "");
}

/** The values of a task line as the owner's schema types them: a list field is split, the rest is text. */
function lineData(
	item: Item,
	entries: Readonly<Record<string, SchemaLike>>,
): { data: Record<string, unknown>; unknown: string[] } {
	const data: Record<string, unknown> = { status: item.status };
	if (item.id !== undefined) data.id = item.id;
	const unknown: string[] = [];
	for (const [key, value] of Object.entries(item.values)) {
		if (CORE_ATTRIBUTES.has(key)) continue;
		const field = Object.hasOwn(entries, key) ? entries[key] : undefined;
		if (field === undefined) {
			unknown.push(key);
			continue;
		}
		data[key] =
			unwrap(field).type === "array" ? listValue(value as string) : value;
	}
	return { data, unknown };
}

/** The values of a task line are checked against the owner's schema, as a block's front matter is. */
function checkLine(item: Item, options: LintOptions, report: Report): void {
	// A line item exists only when there is an owner, and every block type has a schema.
	const schema = options.registry.taskLineOwner!.contribution.schema!;
	const { data, unknown } = lineData(
		item,
		unwrap(schema as unknown as SchemaLike).entries ?? {},
	);
	const check = validateFrontMatter(schema, data);
	if (!check.ok) {
		report("core/schema-invalid", item.node, {
			issues: check.issues.join("; "),
			fields: check.fields,
		});
	}
	for (const key of unknown) report("core/unknown-key", item.node, { key });
}

/** The handles an item assigns, without a leading `@`. */
function assigneesOf(item: Item): string[] {
	const value = item.values.assignees;
	const names =
		typeof value === "string"
			? listValue(value)
			: Array.isArray(value)
				? value.map(String)
				: [];
	return names.map((name) => name.replace(/^@/, ""));
}

/** Assignees need the people plugin; with it, each handle is one of the directory. */
function checkAssignees(
	item: Item,
	options: LintOptions,
	report: Report,
): void {
	const names = assigneesOf(item);
	if (names.length === 0) return;
	const people = options.registry.registrations.some(
		(registration) => registration.pluginId === "builtin:people",
	);
	if (!people) {
		report("core/assignees-without-people", item.node);
		return;
	}
	for (const name of names) {
		const matches = options.context.directory.filter(
			(entry) => entry.name.toLowerCase() === name.toLowerCase(),
		);
		if (matches.length === 0) {
			report("core/unresolved-mention", item.node, { name });
		} else if (matches.every((entry) => entry.archived === true)) {
			report("core/archived-reference", item.node, { name });
		}
	}
}

/** Whether an absolute reminder value lies in the past: a date alone once the day is over. */
function elapsed(
	value: string,
	now: Temporal.Instant,
	timeZone: string,
): boolean {
	const match = ABSOLUTE.exec(value);
	if (match === null) return false;
	try {
		const day = Temporal.PlainDate.from(match[1]!);
		const local = now.toZonedDateTimeISO(timeZone).toPlainDateTime();
		if (match[2] === undefined) {
			return Temporal.PlainDate.compare(day, local.toPlainDate()) < 0;
		}
		const time = day.toPlainDateTime(Temporal.PlainTime.from(match[2]));
		return Temporal.PlainDateTime.compare(time, local) <= 0;
	} catch {
		// Not a date of the calendar: the schema check reports it.
		return false;
	}
}

/** A relative reminder is flagged, and a reminder that has passed. */
function checkReminder(item: Item, options: LintOptions, report: Report): void {
	const value = item.values.remind;
	if (typeof value !== "string") return;
	const { now, draftedAt, timeZone } = options.context;
	const relative = RELATIVE.test(value);
	if (relative) report("core/reminder-relative", item.node);
	if (now === undefined) return;
	// A relative value counts from the draft instant; before the first draft it has not started.
	const from = draftedAt;
	const absolute = relative
		? from === undefined
			? undefined
			: absoluteReminder(value, { now: () => from, timeZone })
		: value;
	if (absolute !== undefined && elapsed(absolute, now, timeZone)) {
		report("core/reminder-in-past", item.node);
	}
}

/** The checks that need one item alone. */
export function checkItem(
	node: Located,
	options: LintOptions,
	report: Report,
): void {
	const item = itemOf(node, options);
	if (item === undefined || !item.owned) return;
	if (item.kind === "taskline") checkLine(item, options, report);
	checkAssignees(item, options, report);
	checkReminder(item, options, report);
}

/** The text of a node and its children. */
function textOf(node: Located): string {
	return node.value ?? (node.children ?? []).map(textOf).join(" ");
}

/** The body of an item: the line's own text, or the block's content. */
function bodyOf(item: Item): string {
	return item.kind === "taskline"
		? textOf(item.node.children?.[0] ?? item.node)
		: textOf({ type: "root", children: item.node.children ?? [] });
}

function wordsOf(text: string): Set<string> {
	return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** Whether two bodies share too few words to be versions of one item. Short texts are never judged. */
function veryDifferent(before: string, after: string): boolean {
	const a = wordsOf(before);
	const b = wordsOf(after);
	if (a.size < 3 || b.size < 3) return false;
	const shared = [...a].filter((word) => b.has(word)).length;
	return shared / (a.size + b.size - shared) < SIMILAR;
}

/**
 * The checks of an ID against the earlier protocols: `items` are the items of the whole document in order,
 * `references` its wiki links. Only the namespaces a plugin vouches for are judged.
 */
export function checkIds(
	items: readonly Item[],
	references: readonly Located[],
	options: LintOptions,
	report: Report,
): void {
	const { earlierOccurrences, knownNamespaces = [] } = options.context;
	const namespaces = new Set(knownNamespaces);
	const judged = (id: string) => namespaces.has(id.slice(0, id.indexOf("-")));
	const known = new Set(earlierOccurrences.map((entry) => entry.id));
	for (const item of items) {
		const { id } = item;
		if (id === undefined || !judged(id)) continue;
		if (!known.has(id)) {
			report("core/unknown-id", item.node, { id });
			continue;
		}
		const earlier = earlierOccurrences.filter((entry) => entry.id === id);
		const status = earlier.findLast((entry) => entry.status !== undefined);
		if (
			item.status !== undefined &&
			status !== undefined &&
			CLOSED.has(status.status!) &&
			!CLOSED.has(item.status)
		) {
			report("core/status-reopened", item.node, { id });
		}
		const body = earlier.findLast((entry) => (entry.body ?? "") !== "");
		if (body !== undefined && veryDifferent(body.body!, bodyOf(item))) {
			report("core/id-body-changed", item.node, { id });
		}
	}
	for (const node of references) {
		const id = String(node.target).trim();
		if (judged(id) && !known.has(id)) report("core/unknown-id", node, { id });
	}
}
