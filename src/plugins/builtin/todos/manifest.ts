import { definePlugin, referenceLink } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import {
	STATUSES,
	TODO_LANG,
	todoBlock,
	todosBlock,
	TODOS_LANG,
} from "./block.ts";
import { todoHref } from "./labels.ts";

/** A count of whole days. */
const days = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3650));
/** Days between repeats, at least one. */
export const interval = v.pipe(
	v.number(),
	v.integer(),
	v.minValue(1),
	v.maxValue(3650),
);
/** The days of reminders, at most ten. */
export const dayList = v.pipe(v.array(days), v.maxLength(10));

/** The defaults of the reminder settings, also what an instance uses that saved none. */
export const REMINDER_DEFAULTS = {
	enabled: true,
	offsetsDays: [1, 0],
	afterCreatedDays: [7],
	overdueRepeatDays: 7,
	sendTime: "08:00",
} as const;

const reminders = v.object({
	enabled: v.optional(
		v.pipe(
			v.boolean(),
			v.title("plugin_builtin_todos_setting_reminders_enabled"),
		),
		REMINDER_DEFAULTS.enabled,
	),
	offsetsDays: v.optional(
		v.pipe(dayList, v.title("plugin_builtin_todos_setting_offsets_days")),
		[...REMINDER_DEFAULTS.offsetsDays],
	),
	afterCreatedDays: v.optional(
		v.pipe(dayList, v.title("plugin_builtin_todos_setting_after_created_days")),
		[...REMINDER_DEFAULTS.afterCreatedDays],
	),
	overdueRepeatDays: v.optional(
		v.nullable(
			v.pipe(interval, v.title("plugin_builtin_todos_setting_overdue_repeat")),
		),
		REMINDER_DEFAULTS.overdueRepeatDays,
	),
	sendTime: v.optional(
		v.pipe(
			v.string(),
			v.regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
			v.metadata({ widget: "time" }),
			v.title("plugin_builtin_todos_setting_send_time"),
		),
		REMINDER_DEFAULTS.sendTime,
	),
});

/** The instance settings: which statuses a carry-over takes along, and the reminders. */
export const globalSettings = v.object({
	carryOver: v.optional(
		v.pipe(
			v.object({
				open: v.optional(
					v.pipe(
						v.boolean(),
						v.title("plugin_builtin_todos_setting_carry_open"),
					),
					true,
				),
				inProgress: v.optional(
					v.pipe(
						v.boolean(),
						v.title("plugin_builtin_todos_setting_carry_in_progress"),
					),
					true,
				),
				waiting: v.optional(
					v.pipe(
						v.boolean(),
						v.title("plugin_builtin_todos_setting_carry_waiting"),
					),
					true,
				),
			}),
			v.title("plugin_builtin_todos_setting_carry_over"),
		),
		{},
	),
	reminders: v.optional(
		v.pipe(reminders, v.title("plugin_builtin_todos_setting_reminders")),
		{},
	),
});

/** What one meeting type overrides for the todos it owns; a value left unset is the instance's. */
export const typeSettings = v.object({
	reminders: v.optional(
		v.pipe(
			v.object({
				enabled: v.optional(
					v.pipe(
						v.boolean(),
						v.metadata({ inherit: true }),
						v.title("plugin_builtin_todos_setting_reminders_enabled"),
					),
				),
				offsetsDays: v.optional(
					v.pipe(
						dayList,
						v.metadata({ inherit: true }),
						v.title("plugin_builtin_todos_setting_offsets_days"),
					),
				),
				afterCreatedDays: v.optional(
					v.pipe(
						dayList,
						v.metadata({ inherit: true }),
						v.title("plugin_builtin_todos_setting_after_created_days"),
					),
				),
				overdueRepeatDays: v.optional(
					v.nullable(
						v.pipe(
							interval,
							v.title("plugin_builtin_todos_setting_overdue_repeat"),
						),
					),
				),
			}),
			v.title("plugin_builtin_todos_setting_reminders"),
		),
		{},
	),
});

/** What a user chooses for themselves. */
export const userSettings = v.object({
	reminders: v.optional(
		v.pipe(v.boolean(), v.title("plugin_builtin_todos_setting_user_reminders")),
		true,
	),
});

export default definePlugin({
	id: "builtin:todos",
	version: "0.13.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	// All optional: without people there are no assignees, without the calendar no deadline events, without
	// mail no reminders. Todos work otherwise.
	dependencies: {
		optional: {
			"builtin:people": "^0.7.0",
			"builtin:calendar": ">=0.9.0 <0.12.0",
			"builtin:mail": ">=0.5.0 <0.8.0",
			"builtin:search": ">=0.1.0 <0.5.0",
		},
	},
	// `create` writes a todo into a protocol, for a plugin that acts on its own too.
	protocolAccess: ["edit"],
	hookPoints: [
		{ name: "todo.before-change", modes: ["collect"] },
		{ name: "reminder.before-send", modes: ["collect"] },
	],
	slots: [{ name: "todo.actions" }, { name: "todo.page" }],
	components: [{ name: "TodoRow" }, { name: "TodoList" }],
	permissions: [
		{
			id: "builtin:todos.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
	],
	settings: {
		global: globalSettings,
		meetingType: typeSettings,
		user: userSettings,
	},
	// The `todo` fence and task lines are the same item with the identity `T`, assigned at the compile; the
	// `todos` query block lists todos where it stands. Both may stand in internal parts.
	syntax: [
		{
			lang: TODO_LANG,
			bare: "markdown",
			body: "markdown",
			schema: todoBlock,
			nesting: { inside: { allow: ["core/internal"] } },
			insert: {
				label: m.insert_todo,
				icon: "square-check",
				order: 30,
				defaultData: {},
			},
			abbreviation: {
				enums: Object.fromEntries(STATUSES.map((word) => [word, "status"])),
				mention: "assignees",
				form: "taskline",
			},
			docs: {
				description: m.docs_todo,
				example: [
					"```todo",
					"---",
					"assignees: [anna, ben]",
					"due: 2027-04-01",
					"---",
					"Ask three companies for a quote.",
					"",
					"- one of them must be local",
					"```",
				].join("\n"),
				shorthand: "todo Send the minutes @anna due:+1w #board",
			},
			identity: {
				namespace: "T",
				taskLines: true,
				activation: "compile",
				assign: async () => undefined,
				resolve: (id) =>
					/^T-\d+$/.test(id) ? referenceLink(id, todoHref(id)) : undefined,
			},
		},
		{
			lang: TODOS_LANG,
			bare: "yaml",
			body: "none",
			schema: todosBlock,
			nesting: { inside: { allow: ["core/internal"] } },
			insert: {
				label: m.insert_todos,
				icon: "list-checks",
				order: 31,
				defaultData: { status: ["open", "in-progress", "waiting"] },
			},
			docs: {
				description: m.docs_todos,
				example: [
					"```todos",
					"status: [open, waiting]",
					"assignee: anna",
					"```",
				].join("\n"),
			},
		},
	],
	docs: { dir: "docs" },
});
