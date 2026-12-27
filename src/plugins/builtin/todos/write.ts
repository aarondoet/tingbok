/*
 * Changing a todo outside of its protocols, and writing a new one into a protocol: who may, what is refused and
 * how a new todo looks in the text.
 */
import {
	AccessDenied,
	ActionAbort,
	type PluginDb,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { handleResolver, mineResolver, type People } from "./assignees.ts";
import { parseDate, STATUSES, UNRESOLVED } from "./block.ts";
import { CHARS } from "./carry.ts";
import { m } from "./i18n.gen.js";
import { instantText, type TodoChange } from "./model.ts";
import type { VisibleTodo } from "./query.ts";
import {
	type ChangeAuthor,
	type Changes,
	changeTodo,
	type EmitChanges,
	type Stored,
} from "./service.ts";
import type { NewTodo, TodoDenial } from "./types.ts";

// ---- The values ---------------------------------------------------------------------------------

const day = v.pipe(
	v.string(),
	v.check((text) => parseDate(text) !== undefined, "date"),
);
const note = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(500));
/** Names of people or tags, without their `@` or `#`, each once. */
const names = v.pipe(
	v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64))),
	v.maxLength(50),
	v.transform((list) => [
		...new Set(list.map((name) => name.replace(/^[@#]/, ""))),
	]),
);

/** A change of a todo; `null` empties a field. */
export const todoChangeInput = v.strictObject({
	status: v.optional(v.picklist(STATUSES)),
	assignees: v.optional(names),
	tags: v.optional(names),
	start: v.optional(v.nullable(day)),
	due: v.optional(v.nullable(day)),
	since: v.optional(v.nullable(day)),
	waiting: v.optional(v.nullable(note)),
});

/** Parses what another plugin passes; an invalid value is that plugin's mistake. */
const parse = <S extends v.GenericSchema>(schema: S, input: unknown) =>
	v.parse(schema, input) as v.InferOutput<S>;

/** What the change sets that the todo does not already say. */
export function differences(
	change: TodoChange,
	state: VisibleTodo["view"]["state"],
): TodoChange {
	return Object.fromEntries(
		Object.entries(change).filter(
			([field, value]) =>
				value !== undefined &&
				JSON.stringify(value) !==
					JSON.stringify(state[field as keyof typeof state] ?? null),
		),
	);
}

// ---- Who may ------------------------------------------------------------------------------------

/** What somebody may change about a todo. */
export interface May {
	status: boolean;
	/** Everything, the status included. */
	edit: boolean;
}

/** The protocol that decides who edits a todo: one of the meeting type that owns it. */
const ownProtocol = ({ todo, occurrences }: Stored): string =>
	(
		occurrences.find((entry) => entry.typeId === todo.typeId) ?? {
			protocolId: todo.originProtocolId,
		}
	).protocolId;

/**
 * What whoever the code acts for may change, for the todos of one request: everything with the right to edit the
 * protocols of the todo's meeting type, and the status for the people it is assigned to.
 */
export function mayChange(
	ctx: Pick<ServerContext, "access" | "actor" | "users">,
	people: People | undefined,
): (entry: VisibleTodo) => Promise<May> {
	const actor = ctx.actor();
	const edits = new Map<string, Promise<boolean>>();
	let own: Promise<ReturnType<typeof mineResolver> | undefined> | undefined;
	const canEdit = (protocolId: string) => {
		let found = edits.get(protocolId);
		if (found === undefined) {
			found = ctx.access.canEdit(protocolId);
			edits.set(protocolId, found);
		}
		return found;
	};
	const resolver = async () => {
		if (people === undefined || actor.kind !== "user") return undefined;
		const user = await ctx.users.get(actor.id!);
		return user && mineResolver(people, handleResolver(people), user);
	};
	return async ({ stored, view }) => {
		if (await canEdit(ownProtocol(stored))) return { status: true, edit: true };
		own ??= resolver();
		const mine = await (await own)?.(view.state.assignees);
		return { status: mine !== undefined, edit: false };
	};
}

// ---- A new todo in the text ---------------------------------------------------------------------

/** Text that a task line holds as it is: one line without the characters that end or open something. */
const LINE_TEXT = /^[^\n{}[\]`]{1,200}$/;
const LINE_NAME = /^[\p{L}\p{N}._-]+$/u;

/** The Markdown of a new todo: a task line when everything fits on one, else a `todo` block. */
export function todoMarkdown(
	id: string,
	todo: Omit<NewTodo, "protocolId" | "typeId" | "anchor">,
): string {
	const text = todo.text.trim();
	const { assignees = [], tags = [], start, due, since, waiting } = todo;
	const status = todo.status ?? "open";
	if (
		LINE_TEXT.test(text) &&
		waiting === undefined &&
		[...assignees, ...tags].every((name) => LINE_NAME.test(name))
	) {
		const attributes = Object.entries({
			assignees: assignees.join(","),
			start,
			due,
			since,
			tags: tags.join(","),
		})
			.filter(([, value]) => value)
			.map(([key, value]) => ` ${key}=${value}`)
			.join("");
		return `- [${CHARS[status]}] ${text} {#${id}${attributes}}`;
	}
	// JSON is YAML, so its strings and lists need no escaping rules of their own.
	const fields = Object.entries({
		id,
		status,
		assignees: assignees.length > 0 ? assignees : undefined,
		start,
		due,
		since,
		waiting,
		tags: tags.length > 0 ? tags : undefined,
	}).flatMap(([key, value]) =>
		value === undefined
			? []
			: [
					`${key}: ${Array.isArray(value) || key === "waiting" ? JSON.stringify(value) : (value as string)}`,
				],
	);
	const longest = Math.max(
		2,
		...[...text.matchAll(/`+/g)].map(([run]) => run.length),
	);
	const fence = "`".repeat(longest + 1);
	return [`${fence}todo`, "---", ...fields, "---", text, fence].join("\n");
}

// ---- Changing and creating ----------------------------------------------------------------------

export interface WriteDeps {
	ctx: Pick<
		ServerContext,
		"access" | "actor" | "audit" | "protocols" | "users"
	>;
	people(): People | undefined;
	/** The todos whoever the code acts for sees. */
	visible(db: PluginDb, ids: readonly string[]): Promise<VisibleTodo[]>;
	/** The reasons other plugins give against a change. */
	denials(input: {
		todoId: string;
		change: TodoChange;
		userId?: string;
	}): Promise<TodoDenial[]>;
	issueId(protocolId: string): Promise<string>;
	emit: EmitChanges;
	/** Queues the one-off reminders of a todo that is open again. */
	remindAgain(stored: Stored): Promise<void>;
	now(): Temporal.Instant;
	today(): Promise<Temporal.PlainDate>;
}

const isOpen = (status: string) =>
	(UNRESOLVED as readonly string[]).includes(status);

export function createWrites(deps: WriteDeps) {
	const { ctx } = deps;

	/** Refuses handles that name nobody. Without the people plugin there is nothing to compare them with. */
	async function requireKnown(handles: readonly string[] | undefined) {
		const people = deps.people();
		if (people === undefined || handles === undefined) return;
		const resolve = handleResolver(people);
		for (const handle of handles) {
			if ((await resolve(handle)) === undefined) {
				throw new ActionAbort(m.error_unknown_assignee);
			}
		}
	}

	/** Changes a todo for whoever the code acts for. `pluginId` names the plugin that asked, if one did. */
	async function change(
		db: PluginDb,
		todoId: string,
		input: TodoChange,
		pluginId?: string,
	): Promise<{ changed: boolean }> {
		const wanted = parse(todoChangeInput, input) as TodoChange;
		const [entry] = await deps.visible(db, [todoId]);
		if (entry === undefined) throw new ActionAbort(m.detail_missing);
		const may = await mayChange(ctx, deps.people())(entry);
		const onlyStatus = Object.keys(wanted).every((key) => key === "status");
		if (!(onlyStatus ? may.status : may.edit)) {
			throw new AccessDenied(`change of ${todoId} without the rights`);
		}
		const values = differences(wanted, entry.view.state);
		if (Object.keys(values).length === 0) return { changed: false };
		// Somebody who is no longer known may stay on the list when others are added.
		await requireKnown(
			values.assignees?.filter(
				(name) => !entry.view.state.assignees.includes(name),
			),
		);
		const actor = ctx.actor();
		const by: ChangeAuthor = {
			...(actor.kind === "user" ? { userId: actor.id! } : {}),
			...(pluginId === undefined ? {} : { pluginId }),
		};
		const [denial] = await deps.denials({
			todoId,
			change: values,
			...(by.userId === undefined ? {} : { userId: by.userId }),
		});
		if (denial !== undefined) throw new ActionAbort(denial.reason);
		const done = await changeTodo(
			db,
			{ todoId, values, by, at: instantText(deps.now()) },
			async (tx, changes: Changes) => {
				await deps.emit(tx, changes);
				await ctx.audit.write(tx, {
					action: "todo.changed",
					subject: todoId,
					data: {
						fields: Object.keys(values),
						...(values.status === undefined ? {} : { status: values.status }),
						...(pluginId === undefined ? {} : { plugin: pluginId }),
					},
				});
			},
		);
		if (done.status.some(({ from, to }) => !isOpen(from) && isOpen(to))) {
			await deps.remindAgain(entry.stored);
		}
		return { changed: done.changed.length > 0 };
	}

	/** The next protocol of a type whose text can be edited: today's or a later one. */
	async function nextProtocol(typeId: string): Promise<string> {
		const { protocols } = await ctx.protocols.find({
			typeId,
			dateFrom: await deps.today(),
			limit: 50,
		});
		const found = protocols.find(
			({ status }) => status !== "published" && status !== "publishing",
		);
		if (found === undefined) throw new ActionAbort(m.error_no_protocol);
		return found.id;
	}

	async function create(
		input: NewTodo,
	): Promise<{ todoId: string; protocolId: string }> {
		const {
			protocolId: named,
			typeId,
			anchor,
			text,
			...fields
		} = input as NewTodo & { typeId: string };
		const values = parse(todoChangeInput, fields) as Omit<
			NewTodo,
			"protocolId" | "typeId"
		>;
		if (text.trim() === "") throw new ActionAbort(m.error_no_text);
		await requireKnown(values.assignees);
		const protocolId = named ?? (await nextProtocol(typeId));
		const agenda = (await ctx.protocols.readAgenda(protocolId)) ?? [];
		const item =
			anchor === undefined
				? (agenda.findLast((entry) => !entry.internal) ?? agenda.at(-1))
				: agenda.find((entry) => entry.anchor === anchor);
		if (item === undefined) throw new ActionAbort(m.error_agenda_item);
		const todoId = await deps.issueId(protocolId);
		await ctx.protocols.appendToItem({
			protocolId,
			anchor: item.anchor,
			markdown: todoMarkdown(todoId, { ...values, text }),
		});
		return { todoId, protocolId };
	}

	return { change, create };
}
