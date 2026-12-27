/*
 * What the todos plugin offers the search index (SPEC §9.1): the kind of todos and their entries. A todo has a
 * public entry when a protocol shows it publicly; its audience is the types of those protocols and its text is
 * what its public occurrences say, so nothing an internal occurrence wrote reaches it. It has an
 * internal entry when an internal appearance exists, with the full text and the assignees.
 */
import type { I18nKey, PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { stateOf, type TodoState } from "./model.ts";
import { load, type Stored } from "./service.ts";
import { viewOf } from "./view.ts";

export const TODO_KIND = "builtin:todos/todo";
export const todoSource = (todoId: string) => `${TODO_KIND}:${todoId}`;

/** The longest first line that a title carries after the identity, in characters. */
const TITLE_LINE = 120;

/** The kind, with its facets. `assignees` is offered only while `builtin:people` is enabled. */
export function todoKind(peopleOn: boolean) {
	return {
		id: TODO_KIND,
		label: m.search_kind_todo,
		icon: "square-check",
		facets: [
			{
				key: "status",
				label: m.filter_status,
				type: "enum" as const,
				options: [
					{ value: "open", label: m.status_open },
					{ value: "in-progress", label: m.status_in_progress },
					{ value: "waiting", label: m.status_waiting },
					{ value: "resolved", label: m.status_resolved },
					{ value: "cancelled", label: m.status_cancelled },
				],
			},
			...(peopleOn
				? [
						{
							key: "assignees",
							label: m.search_facet_assignees,
							type: "handle" as const,
						},
					]
				: []),
			{ key: "tags", label: m.search_facet_tags, type: "tags" as const },
			{ key: "due", label: m.search_facet_due, type: "date" as const },
			{ key: "draft", label: m.draft, type: "boolean" as const },
		],
	};
}

/** A todo's current state, as the table holds it. */
export interface TodoRow {
	id: string;
	typeId: string;
	createdOn: string;
	draft: boolean;
	status: string;
	due: string | null;
	assignees: string[];
	tags: string[];
	waiting: string | null;
	body: string;
	/** The access of the latest occurrence. */
	access: string;
	/** What the public occurrences and changes alone add up to. */
	shown: TodoState;
}

/** Where a todo appears: the access of the place and the type of its protocol. */
export interface AppearanceRow {
	access: string;
	typeId: string;
}

/** The current state of the given todos and their appearances, read from the plugin's own tables. */
export async function loadTodoRows(db: PluginDb, ids: readonly string[]) {
	const todos = new Map<string, TodoRow>();
	const appearances = new Map<string, AppearanceRow[]>(
		ids.map((id) => [id, []]),
	);
	for (const [id, stored] of await load(db, ids)) {
		todos.set(id, { ...stored.todo, shown: publicState(stored) });
		appearances.set(
			id,
			stored.appearances.map(({ access, typeId }) => ({ access, typeId })),
		);
	}
	return { todos, appearances };
}

/** What a todo looks like to somebody who may read every protocol, but no internal part. */
function publicState(stored: Stored): TodoState {
	const view = viewOf(stored, () => ({ read: true, internal: false }));
	// Nobody sees a todo whose latest occurrence is internal; its public entry then shows no state.
	return view?.state ?? stateOf([]);
}

/** The first line of a plain text, cut to the title's length. */
export function firstLine(text: string): string {
	const end = text.indexOf("\n");
	return (end === -1 ? text : text.slice(0, end)).trim().slice(0, TITLE_LINE);
}

const titleOf = (todoId: string, text: string) =>
	[todoId, firstLine(text)].filter((part) => part !== "").join(" ");

const unique = (values: string[]) => [...new Set(values)];

/**
 * The entries of one todo: a public one when a public appearance exists, an internal one when an internal
 * appearance exists. `plainText` turns Markdown into the text the index stores.
 */
export function todoEntries(
	row: TodoRow,
	places: readonly AppearanceRow[],
	options: { peopleOn: boolean; plainText: (markdown: string) => string },
) {
	const shown = places.filter((place) => place.access === "public");
	const hidden = places.filter((place) => place.access === "internal");
	const draftBadge = row.draft ? [{ label: m.draft, icon: "square-pen" }] : [];
	const result: {
		public?: ReturnType<typeof publicEntry>;
		internal?: ReturnType<typeof internalEntry>;
	} = {};

	/*
	 * The public entry shows the body, status, assignees and due date only when the latest occurrence is public, and
	 * then what the public occurrences say: a public one can inherit from an internal one before it.
	 */
	const open = row.access === "public";
	const publicText = open ? options.plainText(row.shown.body) : "";
	if (shown.length > 0) {
		result.public = publicEntry({
			row,
			typeIds: unique(shown.map((place) => place.typeId)),
			title: titleOf(row.id, publicText),
			body: publicText,
			date: open ? dateOf(row, row.shown) : undefined,
			facets: open
				? facetsOf(row, row.shown, options.peopleOn)
				: { draft: row.draft },
			badges: draftBadge,
		});
	}
	if (hidden.length > 0) {
		const text = [options.plainText(row.body), row.waiting ?? ""]
			.filter((part) => part !== "")
			.join("\n");
		result.internal = internalEntry({
			row,
			typeIds: unique(hidden.map((place) => place.typeId)),
			title: titleOf(row.id, text),
			body: text,
			facets: facetsOf(row, row, options.peopleOn),
			badges: draftBadge,
		});
	}
	return result;
}

/** The values of a todo that an entry shows, from its row or from what a public reader sees. */
type Shown = {
	status: string;
	due?: string | null;
	assignees: string[];
	tags: string[];
};

const dateOf = (row: TodoRow, { due }: Shown) =>
	Temporal.PlainDate.from(due ?? row.createdOn);

function facetsOf(row: TodoRow, shown: Shown, peopleOn: boolean) {
	return {
		status: shown.status,
		...(peopleOn ? { assignees: shown.assignees } : {}),
		tags: shown.tags,
		...(shown.due ? { due: Temporal.PlainDate.from(shown.due) } : {}),
		draft: row.draft,
	};
}

function publicEntry(input: {
	row: TodoRow;
	typeIds: string[];
	title: string;
	body: string;
	date: Temporal.PlainDate | undefined;
	facets: Record<string, string | string[] | boolean | Temporal.PlainDate>;
	badges: {
		label: I18nKey;
		icon: string;
	}[];
}) {
	return {
		sourceKey: todoSource(input.row.id),
		kind: TODO_KIND,
		access: "public" as const,
		audience: { typeIds: input.typeIds },
		languageTypeId: input.row.typeId,
		title: input.title,
		body: input.body,
		url: `/x/builtin/todos/${input.row.id}`,
		facets: input.facets,
		badges: input.badges,
		...(input.date ? { date: input.date } : {}),
	};
}

function internalEntry(input: {
	row: TodoRow;
	typeIds: string[];
	title: string;
	body: string;
	facets: Record<string, string | string[] | boolean | Temporal.PlainDate>;
	badges: { label: I18nKey; icon: string }[];
}) {
	return {
		sourceKey: todoSource(input.row.id),
		kind: TODO_KIND,
		access: "internal" as const,
		audience: { typeIds: input.typeIds },
		languageTypeId: input.row.typeId,
		title: input.title,
		body: input.body,
		url: `/x/builtin/todos/${input.row.id}`,
		linkPermission: "builtin:todos.read",
		date: dateOf(input.row, input.row),
		facets: input.facets,
		badges: input.badges,
	};
}
