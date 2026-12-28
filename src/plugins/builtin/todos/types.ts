/*
 * The public API of `builtin:todos`: what other plugins read and write (`ctx.plugins.get("builtin:todos")`), the
 * events they observe (`ctx.hooks.after("builtin:todos/todo.created", …)`, delivered at least once), the points
 * where they can refuse, and the slots and components of its pages.
 */
import type { HookSpec, I18nKey } from "@tingbok/plugin-sdk";
import type { Component } from "svelte";
import type { TodoStatus } from "./block.ts";
import type { TodoChange } from "./model.ts";
import type { TodoDto } from "./dto.ts";

export type { TodoChange, TodoDto, TodoStatus };

/** A todo as another plugin reads it. Dates are `YYYY-MM-DD`. */
export interface TodoInfo {
	/** `T-<n>`. */
	id: string;
	/** The meeting type that raised it. */
	typeId: string;
	status: TodoStatus;
	start?: string;
	due?: string;
	/** Since when it has been waiting. */
	since?: string;
	/** What it waits for. */
	waiting?: string;
	/** Handles of people and people groups. */
	assignees: string[];
	tags: string[];
	/** The text, without its formatting. */
	body: string;
	/** True until the protocol that raised it is published. */
	draft: boolean;
	/** The day of the meeting that raised it. */
	createdOn: string;
	/** The protocols it occurs or is referred to in, earliest first. */
	protocolIds: string[];
}

/** The public text of a todo. */
export interface PublicTodoText {
	/** The latest protocol whose public part has the todo. */
	protocolId: string;
	/** The text, without its formatting. */
	body: string;
}

/** Which todos `list` returns. An absent key does not filter. */
export interface TodoQuery {
	ids?: readonly string[];
	status?: readonly TodoStatus[];
	/** Handles; the handle of a group also finds the todos of its members. */
	assignee?: readonly string[];
	tag?: readonly string[];
	/** The first and last due date, inclusive. */
	dueFrom?: string;
	dueTo?: string;
	/** Ids of the meeting types that raised them. */
	typeIds?: readonly string[];
	/** Only the todos that occur or are referred to in this protocol. */
	protocolId?: string;
}

/** A new todo, and where it goes: a protocol, or the next protocol of a meeting type that can be edited. */
export type NewTodo = (
	| { protocolId: string; typeId?: undefined }
	| { typeId: string; protocolId?: undefined }
) & {
	/** The agenda item (`readAgenda`); without it the last one, a public one if there is any. */
	anchor?: string;
	/** Markdown, one line or more. */
	text: string;
	status?: TodoStatus;
	start?: string;
	due?: string;
	since?: string;
	waiting?: string;
	assignees?: readonly string[];
	tags?: readonly string[];
};

/**
 * What another plugin does with todos, for whoever its code acts for. A reader gets what the pages show them, and
 * nothing without `builtin:todos.read`; the system reads and changes everything.
 *
 * A change is refused with an `ActionAbort`, whose reason is a text for the user, or with `AccessDenied` for
 * somebody without the rights.
 */
export interface TodosExports {
	get(id: string): Promise<TodoInfo | undefined>;
	/**
	 * What the public parts of the protocols say about a todo, also for a caller who may read internal ones: for a
	 * text that leaves the app, such as a message to a chat. `undefined` when its latest occurrence is internal, as
	 * for a reader without that right.
	 */
	publicText(id: string): Promise<PublicTodoText | undefined>;
	/** Soonest due date first. */
	list(query?: TodoQuery): Promise<TodoInfo[]>;
	/**
	 * Writes a new todo into the text of a protocol that can still be edited, for a user with their right to edit
	 * it. The todo exists from the next compile of that protocol; the number is known at once. Refused when the
	 * meeting type has no such protocol, or the protocol no agenda item.
	 */
	create(todo: NewTodo): Promise<{ todoId: string; protocolId: string }>;
	/**
	 * Changes a todo outside of its protocols, also of published ones; their texts stay as they are. What is
	 * written into a protocol later counts again. The people a todo is assigned to may change its status; those who
	 * may edit the protocols of its meeting type may change everything. `changed` is false when nothing differs.
	 */
	change(id: string, change: TodoChange): Promise<{ changed: boolean }>;
	/** `change` of the status. */
	setStatus(id: string, status: TodoStatus): Promise<{ changed: boolean }>;
	/** `change` of the assignees: these handles in place of the ones before. */
	assign(id: string, handles: readonly string[]): Promise<{ changed: boolean }>;
}

/** What a handler of `todo.before-change` or `reminder.before-send` returns to refuse. */
export interface TodoDenial {
	reason: I18nKey;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:todos": TodosExports;
	}
	interface PluginClientExports {
		"builtin:todos": {
			/** One todo by its number, as the app's lists show it. */
			TodoRow: Component<{ id: string; compact?: boolean }>;
			/** The todos that match a filter, for whoever is signed in. */
			TodoList: Component<{
				/** The accessible name of the list. */
				label: string;
				status?: TodoStatus[];
				assignee?: string;
				tag?: string;
				typeId?: string;
				/** Only the user's own todos. */
				mine?: boolean;
				compact?: boolean;
			}>;
		};
	}
	interface PluginSlots {
		/** At the end of each todo in a list. */
		"builtin:todos/todo.actions": { todoId: string };
		/** On a todo's own page, below its state. */
		"builtin:todos/todo.page": { todoId: string };
	}
	interface PluginComponents {
		"builtin:todos/TodoRow": {
			todo: TodoDto;
			compact: boolean;
			/** Whether the reader may open the todo's page. */
			linked: boolean;
			/** Whether controls that need JavaScript are offered. */
			history: boolean;
		};
		"builtin:todos/TodoList": {
			todos: readonly TodoDto[];
			empty: string;
			label: string;
			compact: boolean;
			linked: boolean;
			history: boolean;
		};
	}
	interface PluginHookPoints {
		/**
		 * Before a todo is changed outside of its protocols, by a user or a plugin. A reason refuses it. What
		 * somebody types into a protocol is not asked about.
		 */
		"builtin:todos/todo.before-change": HookSpec<
			{ todoId: string; change: TodoChange; userId?: string },
			"collect",
			TodoDenial
		>;
		/**
		 * Before a reminder of a todo goes to a person. A reason leaves this todo out of the mail, for good: the same
		 * reminder is not tried again.
		 */
		"builtin:todos/reminder.before-send": HookSpec<
			{ todoId: string; personId: string; kind: "digest" | "one-off" },
			"collect",
			TodoDenial
		>;
	}
	interface PluginEvents {
		"builtin:todos/todo.created": { todoId: string };
		"builtin:todos/todo.deleted": { todoId: string };
		"builtin:todos/todo.status-changed": {
			todoId: string;
			from: TodoStatus;
			to: TodoStatus;
		};
		"builtin:todos/todo.assigned": {
			todoId: string;
			added: string[];
			removed: string[];
		};
		"builtin:todos/todo.changed": { todoIds: string[] };
	}
}
