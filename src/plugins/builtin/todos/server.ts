import {
	ActionAbort,
	defineServer,
	exportsFor,
	forActor,
	type PluginDb,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { assigneesOf, handleResolver, mineResolver } from "./assignees.ts";
import {
	STATUSES,
	TODO_ID,
	type TodoStatus,
	todosBlock,
	TODOS_LANG,
	UNRESOLVED,
} from "./block.ts";
import { syncDeadline } from "./calendar.ts";
import { carryCandidates, carryLines } from "./carry.ts";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import manifest, {
	globalSettings,
	typeSettings,
	userSettings,
} from "./manifest.ts";
import { todosHtml } from "./pdf.ts";
import {
	instantText,
	issuedOnly,
	stateOf,
	type TodoChange,
	todosOf,
} from "./model.ts";
import {
	type NotifyDeps,
	oneOffInstant,
	type OneOff,
	scanReminders,
	sendOneOff,
} from "./notify.ts";
import {
	byDue,
	filterTodos,
	type ReadAccess,
	rightsFor,
	type VisibleTodo,
	visibleTodos,
} from "./query.ts";
import { todo, todoProtocol } from "./schema.ts";
import {
	loadTodoRows,
	TODO_KIND,
	todoEntries,
	todoKind,
	todoSource,
} from "./search.ts";
import { ownReminders } from "./type-form.ts";
import type { TodoDenial, TodoInfo, TodoQuery, TodosExports } from "./types.ts";
import {
	type ChangeRow,
	type Changes,
	forgetChanges,
	issueId,
	issuedIds,
	knownIds,
	load,
	reconcile,
	type Reminders,
	removeProtocol,
	updateProtocol,
} from "./service.ts";
import { visibleChanges } from "./view.ts";
import { createWrites, mayChange, todoChangeInput } from "./write.ts";
import { eq } from "drizzle-orm";

/** The days a change stays that belongs to no todo any more: its line may have been cut to be pasted again. */
const LOST_CHANGE_DAYS = 30;

/** The todos one full search sync writes per step. */
const SEARCH_BATCH = 200;

/** Signed-in users see the todos of what they may read. */
const PERMISSION_READ = "builtin:todos.read";
/** Carrying todos over writes into the protocol. */
const PERMISSION_EDIT = "core:protocol.edit";
/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";

const status = v.picklist(STATUSES);

const assignee = v.object({
	handle: v.string(),
	name: v.string(),
	kind: v.picklist(["person", "people-group", "unknown"]),
	archived: v.boolean(),
});

/** A todo as one reader sees it. */
const todoView = v.object({
	id: v.string(),
	typeId: v.string(),
	typeName: v.string(),
	status,
	start: v.optional(v.string()),
	due: v.optional(v.string()),
	since: v.optional(v.string()),
	assignees: v.array(assignee),
	waiting: v.optional(v.string()),
	tags: v.array(v.string()),
	body: v.string(),
	draft: v.boolean(),
	createdOn: v.string(),
	/** In how many protocols the reader sees it. */
	protocols: v.number(),
	/** How it is the reader's own, on "My todos". */
	mine: v.optional(
		v.object({ direct: v.boolean(), groups: v.array(v.string()) }),
	),
	/** What the reader may change about it here; absent where nothing can be changed. */
	may: v.optional(v.object({ status: v.boolean(), edit: v.boolean() })),
});

export type TodoDto = v.InferOutput<typeof todoView>;

/** What a `todos` block shows where a protocol is read. */
export type TodosViewData = {
	/** The block's filter is wrong. */
	invalid: boolean;
	todos: TodoDto[];
	/** Whether the reader may open the pages of the todos. */
	linked: boolean;
};

const place = v.object({
	protocolId: v.string(),
	slug: v.string(),
	title: v.string(),
	typeName: v.string(),
	date: v.string(),
	draft: v.boolean(),
	kind: v.picklist(["occurrence", "reference"]),
	internal: v.boolean(),
	agendaTitle: v.optional(v.string()),
	agendaAnchor: v.optional(v.string()),
	/** The todo at that point, for an occurrence. */
	status: v.optional(status),
	assignees: v.optional(v.array(assignee)),
});

export type PlaceDto = v.InferOutput<typeof place>;

/** A change made outside of the protocols. An emptied field is null. */
const madeChange = v.object({
	/** The date and time of day in the instance's zone, `YYYY-MM-DDTHH:mm`. */
	at: v.string(),
	/** The account that made it, unless it is gone. */
	by: v.optional(v.string()),
	/** The plugin that made it, for that account or on its own. */
	plugin: v.optional(v.string()),
	status: v.optional(status),
	start: v.optional(v.nullable(v.string())),
	due: v.optional(v.nullable(v.string())),
	since: v.optional(v.nullable(v.string())),
	waiting: v.optional(v.nullable(v.string())),
	assignees: v.optional(v.array(assignee)),
	tags: v.optional(v.array(v.string())),
});

export type ChangeDto = v.InferOutput<typeof madeChange>;

const text = v.pipe(v.string(), v.maxLength(200));

const declared = {
	list: {
		input: v.object({
			scope: v.picklist(["all", "mine"]),
			status: v.optional(v.array(status)),
			assignee: v.optional(text),
			tag: v.optional(text),
			dueFrom: v.optional(text),
			dueTo: v.optional(text),
			typeId: v.optional(text),
			id: v.optional(v.pipe(v.string(), v.regex(TODO_ID))),
		}),
		output: v.object({
			/** Whether assignees are on. */
			people: v.boolean(),
			/** The meeting types of the visible todos with their open counts. */
			types: v.array(
				v.object({ id: v.string(), name: v.string(), open: v.number() }),
			),
			todos: v.array(todoView),
		}),
	},
	get: {
		input: v.object({ id: v.pipe(v.string(), v.regex(TODO_ID)) }),
		output: v.object({
			todo: v.optional(todoView),
			places: v.array(place),
			changes: v.array(madeChange),
			/** Whether assignees are on. */
			people: v.boolean(),
		}),
	},
	change: {
		input: v.object({
			id: v.pipe(v.string(), v.regex(TODO_ID)),
			change: todoChangeInput,
		}),
		/** The todo as it is now, if the user still sees it. */
		output: v.object({ todo: v.optional(todoView) }),
	},
	ofProtocol: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({ todos: v.array(todoView) }),
	},
	query: {
		input: v.object({
			protocolId: v.string(),
			attributes: v.record(v.string(), v.unknown()),
		}),
		output: v.object({
			invalid: v.boolean(),
			/** An `assignee` key that was ignored because assignees are off. */
			assigneeIgnored: v.boolean(),
			todos: v.array(todoView),
		}),
	},
	carryOptions: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			agenda: v.array(v.object({ anchor: v.string(), title: v.string() })),
			count: v.number(),
		}),
	},
	carryOver: {
		input: v.object({ protocolId: v.string(), anchor: v.string() }),
		output: v.object({ added: v.number() }),
	},
	// The plugin's section of the meeting type form: the type's own reminder settings and the instance's.
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			own: ownReminders,
			instance: v.object({
				enabled: v.boolean(),
				offsetsDays: v.array(v.number()),
				afterCreatedDays: v.array(v.number()),
				overdueRepeatDays: v.nullable(v.number()),
			}),
		}),
	},
	saveTypeSettings: {
		input: v.object({ typeId: v.string(), own: ownReminders }),
		output: v.object({ saved: v.boolean() }),
	},
	status: {
		input: v.object({}),
		output: v.object({
			people: v.boolean(),
			calendar: v.boolean(),
			/** Mail runs and an SMTP server is set. */
			mail: v.boolean(),
		}),
	},
};

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		registerDatasets(ctx.datasets, {
			personOf: async (handle) => {
				const found = await ctx.plugins
					.get("builtin:people")
					?.resolveHandle(handle.replace(/^@/, ""));
				return found?.type === "person" ? found.personId : undefined;
			},
			timeZone: () => ctx.time.getTimezone(),
			access: ctx.access,
		});
		const people = () => ctx.plugins.get("builtin:people");
		// The calendar is optional and may start after this plugin; its source kinds are per process, so the kind
		// is registered on every lookup (an idempotent write).
		const calendar = () => {
			const found = ctx.plugins.get("builtin:calendar");
			found?.registerSourceKind({
				id: "deadline",
				label: m.source_kind_deadlines,
				defaultEnabled: true,
			});
			return found;
		};

		const createdEvent = ctx.events.define(
			"todo.created",
			v.object({ todoId: v.string() }),
		);
		const deletedEvent = ctx.events.define(
			"todo.deleted",
			v.object({ todoId: v.string() }),
		);
		const statusEvent = ctx.events.define(
			"todo.status-changed",
			v.object({ todoId: v.string(), from: status, to: status }),
		);
		const assignedEvent = ctx.events.define(
			"todo.assigned",
			v.object({
				todoId: v.string(),
				added: v.array(v.string()),
				removed: v.array(v.string()),
			}),
		);
		const changedEvent = ctx.events.define(
			"todo.changed",
			v.object({ todoIds: v.array(v.string()) }),
		);
		const emit = async (tx: typeof ctx.db, changes: Changes) => {
			for (const todoId of changes.created) {
				await createdEvent.emit(tx, { todoId });
			}
			for (const todoId of changes.deleted) {
				await deletedEvent.emit(tx, { todoId });
			}
			for (const change of changes.status) {
				await statusEvent.emit(tx, change);
			}
			for (const change of changes.assigned) {
				await assignedEvent.emit(tx, change);
			}
			await changedEvent.emit(tx, { todoIds: changes.changed });
		};

		const beforeChange = ctx.hooks.defineHook(
			"todo.before-change",
			v.object({
				todoId: v.string(),
				change: todoChangeInput,
				userId: v.optional(v.string()),
			}),
		);
		const beforeReminder = ctx.hooks.defineHook(
			"reminder.before-send",
			v.object({
				todoId: v.string(),
				personId: v.string(),
				kind: v.picklist(["digest", "one-off"]),
			}),
		);
		/** The reasons the handlers of one of the points above give. */
		const denials = async (
			point: typeof beforeChange | typeof beforeReminder,
			payload: Record<string, unknown>,
		): Promise<TodoDenial[]> =>
			(await ctx.hooks.run(
				point as never,
				payload as never,
			)) as unknown as TodoDenial[];

		const notify: NotifyDeps = {
			// Read when it is used: setup must work without a database.
			get db() {
				return ctx.db;
			},
			people,
			mail: () => ctx.plugins.get("builtin:mail"),
			settings: async () =>
				v.parse(globalSettings, await ctx.settings.global.get()).reminders,
			typeSettings: async (typeId) =>
				v.parse(typeSettings, await ctx.settings.type(typeId).get()).reminders,
			wants: async (userId) =>
				v.parse(userSettings, await ctx.settings.user(userId).get()).reminders,
			timeZone: (context) => ctx.time.getTimezone(context),
			protocol: async (protocolId) => {
				const found = await ctx.protocols.get(protocolId);
				return found === undefined
					? undefined
					: {
							title: found.title ?? found.slug,
							date: found.date.toString(),
						};
			},
			baseUrl: ctx.config.baseUrl,
			now: () => Temporal.Now.instant(),
			withheld: async (reminder) =>
				(await denials(beforeReminder, reminder)).length > 0,
		};

		// The identity of a task line or `todo` block is the next value of the plugin's sequence, `T-<n>`.
		ctx.identity.assign(async (request) =>
			request.namespace === "T"
				? issueId(ctx.db, request.protocolId)
				: undefined,
		);

		// -- One-off reminders and the scan ---------------------------------------------------------

		const draftedAtOf = async (protocolId: string) => {
			const [row] = await ctx.db
				.select({ draftedAt: todoProtocol.draftedAt })
				.from(todoProtocol)
				.where(eq(todoProtocol.protocolId, protocolId));
			return row?.draftedAt ?? null;
		};

		const jobKey = (protocolId: string, todoId: string) =>
			`${protocolId}:${todoId}`;

		/** Queues, replaces and removes the one-off reminder jobs of a protocol. */
		const scheduleReminders = async (
			protocolId: string,
			reminders: Reminders,
		) => {
			for (const todoId of reminders.removed) {
				await ctx.jobs.cancel("remind", { key: jobKey(protocolId, todoId) });
			}
			if (reminders.set.length === 0) return;
			const stored = await load(
				ctx.db,
				reminders.set.map((entry) => entry.todoId),
			);
			const draftedAt = await draftedAtOf(protocolId);
			for (const { todoId } of reminders.set) {
				const found = stored.get(todoId);
				if (
					found === undefined ||
					!(UNRESOLVED as readonly string[]).includes(found.todo.status)
				) {
					continue;
				}
				const instant = await oneOffInstant(
					notify,
					found,
					protocolId,
					draftedAt,
				);
				// A time that has passed is skipped; a job still waiting checks the value when it runs.
				if (
					instant === undefined ||
					Temporal.Instant.compare(instant, notify.now()) <= 0
				) {
					continue;
				}
				const key = jobKey(protocolId, todoId);
				await ctx.jobs.cancel("remind", { key });
				await ctx.jobs.enqueue<OneOff>(
					"remind",
					{ protocolId, todoId, instant: instant.toString() },
					{ key, startAfter: instant },
				);
			}
		};

		ctx.jobs.define<OneOff>("remind", async (job) => {
			await sendOneOff(notify, job, await draftedAtOf(job.protocolId));
		});

		/** Queues the scan of the next full hour; the key of the hour makes a second request a no-op. */
		const ensureScan = async () => {
			const slot = notify
				.now()
				.round({ smallestUnit: "hour", roundingMode: "floor" })
				.add({ hours: 1 });
			await ctx.jobs.enqueue(
				"scan",
				{ slot: slot.toString() },
				{ key: `scan:${slot.toString()}`, startAfter: slot },
			);
		};
		ctx.jobs.define<{ slot: string }>("scan", async ({ slot }) => {
			await ensureScan();
			await scanReminders(notify, slot);
			await forgetChanges(
				ctx.db,
				instantText(notify.now().subtract({ hours: 24 * LOST_CHANGE_DAYS })),
			);
		});

		// -- The projection -------------------------------------------------------------------------

		const remove = async (protocolId: string) => {
			const { reminders } = await removeProtocol(ctx.db, protocolId, emit);
			await scheduleReminders(protocolId, reminders);
		};

		// A compile reads the protocol's current text, internal parts included, and replaces its rows.
		ctx.hooks.after("protocol.compiled", async ({ protocolId }) => {
			await ensureScan();
			const summary = await ctx.protocols.get(protocolId);
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "internal",
			});
			if (summary === undefined || tree === undefined) {
				await remove(protocolId);
				return;
			}
			const { reminders } = await reconcile(
				ctx.db,
				{
					protocol: {
						protocolId,
						typeId: summary.typeId,
						startsAt: summary.date.toString(),
						draft: summary.status !== "published",
						draftedAt: summary.draftedAt?.toString() ?? null,
					},
					todos: issuedOnly(todosOf(tree), await issuedIds(ctx.db)),
					agenda: (await ctx.protocols.readAgenda(protocolId)) ?? [],
					at: instantText(notify.now()),
				},
				emit,
			);
			await scheduleReminders(protocolId, reminders);
		});
		ctx.hooks.after("protocol.publish", async ({ protocolId }) => {
			await updateProtocol(ctx.db, protocolId, { draft: false }, emit);
		});
		ctx.hooks.after("protocol.unpublish", async ({ protocolId }) => {
			await updateProtocol(ctx.db, protocolId, { draft: true }, emit);
		});
		ctx.hooks.after("protocol.update-meta", async ({ protocolId }) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return;
			await updateProtocol(
				ctx.db,
				protocolId,
				{ startsAt: summary.date.toString(), typeId: summary.typeId },
				emit,
			);
		});
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await remove(protocolId);
		});

		// -- Deadline events ------------------------------------------------------------------------

		const syncDeadlines = async (todoIds?: readonly string[]) => {
			const found = calendar();
			if (found === undefined) return;
			const stored = await load(ctx.db, todoIds);
			const deps = {
				calendar: found,
				people: people(),
				baseUrl: ctx.config.baseUrl,
			};
			for (const id of todoIds ?? stored.keys()) {
				await syncDeadline(deps, id, stored.get(id));
			}
		};
		// -- The search index -------------------------------------------------------------------

		/** The search plugin's push API, when it is enabled. Its kind is registered on every lookup (idempotent). */
		async function searchIndex() {
			const index = ctx.plugins.get("builtin:search");
			if (!index) return undefined;
			await index.registerSourceKind(todoKind(people() !== undefined));
			return index;
		}

		/** Writes the entries of the given todos; a kind of entry a todo no longer has is removed. */
		const pushTodos = async (todoIds: readonly string[], syncRun?: string) => {
			const index = await searchIndex();
			if (!index) return;
			const { todos, appearances } = await loadTodoRows(ctx.db, todoIds);
			const options = {
				peopleOn: people() !== undefined,
				plainText: (markdown: string) => ctx.text.toPlainText(markdown).body,
			};
			for (const id of todoIds) {
				const row = todos.get(id);
				const entries = row
					? todoEntries(row, appearances.get(id)!, options)
					: {};
				if (entries.public) {
					await index.upsertEntry(entries.public, { syncRun: syncRun ?? "" });
				} else {
					await index.removeEntry(todoSource(id), "public");
				}
				if (entries.internal) {
					await index.upsertEntry(entries.internal, { syncRun: syncRun ?? "" });
				} else {
					await index.removeEntry(todoSource(id), "internal");
				}
			}
		};

		/** Writes every todo and removes the entries that this run did not write: the full sync. */
		ctx.jobs.define("sync-search", async () => {
			const index = await searchIndex();
			if (!index) return;
			const run = await index.beginSync(TODO_KIND);
			const ids = (await ctx.db.select({ id: todo.id }).from(todo)).map(
				(row) => row.id,
			);
			for (let start = 0; start < ids.length; start += SEARCH_BATCH) {
				await pushTodos(ids.slice(start, start + SEARCH_BATCH), run);
			}
			await index.endSync(TODO_KIND, run);
		});
		const queueSync = () =>
			ctx.jobs.enqueue("sync-search", {}, { key: "sync-search" });

		ctx.hooks.after("builtin:todos/todo.changed", async ({ todoIds }) => {
			await syncDeadlines(todoIds);
			await pushTodos(todoIds);
		});
		ctx.hooks.after("builtin:todos/todo.deleted", async ({ todoId }) => {
			await (await searchIndex())?.removeEntry(todoSource(todoId));
		});
		ctx.hooks.after("builtin:search/rebuild", queueSync);
		// Who a deadline reaches changes with the people: every event is written again.
		const resync = async () => {
			await syncDeadlines();
		};
		ctx.hooks.after("builtin:people/person.archived", resync);
		ctx.hooks.after("builtin:people/person.merged", resync);
		ctx.hooks.after("builtin:people/membership.added", resync);
		ctx.hooks.after("builtin:people/membership.removed", resync);
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId === ctx.id) await ensureScan();
			if (pluginId === "builtin:people" || pluginId === "builtin:calendar") {
				await syncDeadlines();
			}
			if (
				pluginId === ctx.id ||
				pluginId === "builtin:people" ||
				pluginId === "builtin:search"
			) {
				await queueSync();
			}
		});
		ctx.hooks.after("plugin.disable", async ({ pluginId }) => {
			if (pluginId === "builtin:people") {
				await syncDeadlines();
				await queueSync();
			}
		});
		calendar();

		// -- Lint and mentions ----------------------------------------------------------------------

		/**
		 * Every ID the plugin knows. Status and body come only from occurrences in protocols before the linted
		 * one, of types whose internal parts the reader may read. A status set outside of the protocols comes last,
		 * so that a line that says otherwise is pointed out.
		 */
		ctx.hooks.collect("lint.occurrences", async ({ protocolId, actor }) => {
			const forReader = forActor(ctx, actor);
			const readable = new Set(
				(await forReader(() => ctx.types.readable())).map((type) => type.id),
			);
			const summary = await ctx.protocols.get(protocolId);
			const startsAt = summary?.date.toString() ?? "";
			const stored = await load(ctx.db);
			const rights = await forReader(() =>
				rightsFor(
					ctx.access,
					[...stored.values()].flatMap((entry) =>
						entry.occurrences.map((found) => found.protocolId),
					),
				),
			);
			const occurrences = [...stored.values()].flatMap((entry) => {
				const earlier = entry.occurrences.filter(
					(found) =>
						found.protocolId !== protocolId &&
						found.startsAt < startsAt &&
						readable.has(found.typeId) &&
						(found.access === "public" || rights(found.protocolId).internal),
				);
				const changes = visibleChanges(
					entry.changes.filter((change) => change.values.status !== undefined),
					entry.occurrences,
					rights,
				);
				const { id } = entry.todo;
				return [
					...earlier.map((found) => ({
						id,
						protocolId: found.protocolId,
						...(found.values.status === undefined
							? {}
							: { status: found.values.status }),
						...(found.values.body === undefined
							? {}
							: { body: found.values.body }),
					})),
					...(changes.length === 0
						? []
						: [
								{
									id,
									protocolId: changes.at(-1)!.protocolId,
									status: stateOf(earlier, changes).status,
								},
							]),
				];
			});
			const given = new Set(occurrences.map((entry) => entry.id));
			const others = (await knownIds(ctx.db))
				.filter((id) => !given.has(id))
				.map((id) => ({ id, protocolId: "" }));
			return { namespace: "T", occurrences: [...occurrences, ...others] };
		});

		// `assignees` is this plugin's field: its names are those of people and people groups.
		ctx.hooks.collect("mention.resolve", async ({ name, field }) => {
			if (field !== "assignees") return undefined;
			const found = await people()?.resolveHandle(name);
			if (found === undefined) return undefined;
			return {
				tier: "field" as const,
				kind: found.type,
				id: found.type === "person" ? found.personId : found.groupId,
				label: found.displayName,
				pluginId: ctx.id,
			};
		});

		// -- Reading --------------------------------------------------------------------------------

		/** Turns what a reader sees into the DTOs, with the names of types and assignees. */
		const presenter = () => {
			const types = new Map<string, Promise<string>>();
			const typeName = (typeId: string) => {
				let name = types.get(typeId);
				if (name === undefined) {
					// The type that owns a todo can be another one than the reader's: its name is no secret.
					name = ctx
						.asSystem(() => ctx.protocols.getType(typeId))
						.then((type) => type?.name ?? "");
					types.set(typeId, name);
				}
				return name;
			};
			const found = people();
			const resolve = found === undefined ? undefined : handleResolver(found);
			const assignees = async (handles: readonly string[]) =>
				resolve === undefined ? [] : assigneesOf(resolve, handles);
			const todo = async ({ stored, view }: VisibleTodo): Promise<TodoDto> => ({
				id: stored.todo.id,
				typeId: stored.todo.typeId,
				typeName: await typeName(stored.todo.typeId),
				...view.state,
				assignees: await assignees(view.state.assignees),
				draft: stored.todo.draft,
				createdOn: view.occurrences[0]!.startsAt.slice(0, 10),
				protocols: new Set(view.places.map((entry) => entry.protocolId)).size,
			});
			const may = mayChange(ctx, found);
			/** A todo where the reader can change it. */
			const own = async (entry: VisibleTodo): Promise<TodoDto> => ({
				...(await todo(entry)),
				may: await may(entry),
			});
			return { typeName, assignees, todo, own };
		};

		// An action reads through its own transaction: a second connection of the plugin's small pool, taken
		// while one is held, can leave concurrent calls waiting for each other.
		const visible = async (
			db: typeof ctx.db,
			ids?: readonly string[],
			access: ReadAccess = ctx.access,
		) => visibleTodos(access, (await load(db, ids)).values());

		const writes = createWrites({
			ctx,
			people,
			visible,
			denials: (input) => denials(beforeChange, input),
			issueId: (protocolId) => issueId(ctx.db, protocolId),
			emit,
			remindAgain: async ({ occurrences }) => {
				for (const { protocolId, todoId, remind } of occurrences) {
					if (remind === undefined) continue;
					await scheduleReminders(protocolId, {
						set: [{ todoId, remind }],
						removed: [],
					});
				}
			},
			now: notify.now,
			today: async () =>
				notify
					.now()
					.toZonedDateTimeISO(await ctx.time.getTimezone())
					.toPlainDate(),
		});

		ctx.actions.define("change", {
			...declared.change,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				await writes.change(db, input.id, input.change as TodoChange);
				const [entry] = await visible(db, [input.id]);
				return entry === undefined
					? {}
					: { todo: await presenter().own(entry) };
			},
		});

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => {
				const instance = await notify.settings();
				return {
					own: v.parse(typeSettings, await ctx.settings.type(typeId).get())
						.reminders,
					instance: {
						enabled: instance.enabled,
						offsetsDays: [...instance.offsetsDays],
						afterCreatedDays: [...instance.afterCreatedDays],
						overdueRepeatDays: instance.overdueRepeatDays,
					},
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, own }, { db }) => {
				// `null` clears a value, so the instance's applies; "off" stores no repeat.
				await ctx.settings.type(typeId).set({
					reminders: {
						enabled: own.enabled ?? null,
						offsetsDays: own.offsetsDays ?? null,
						afterCreatedDays: own.afterCreatedDays ?? null,
						overdueRepeatDays:
							own.overdueRepeatDays === null
								? "off"
								: (own.overdueRepeatDays ?? null),
					},
				} as never);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return { saved: true };
			},
		});

		ctx.actions.define("list", {
			...declared.list,
			permission: PERMISSION_READ,
			handler: async (input, { db, actor }) => {
				const directory = people();
				const present = presenter();
				let todos = await visible(db, input.id ? [input.id] : undefined);
				const mine = new Map<string, NonNullable<TodoDto["mine"]>>();
				if (input.scope === "mine") {
					const user =
						actor.id === undefined ? undefined : await ctx.users.get(actor.id);
					if (directory === undefined || user === undefined) todos = [];
					else {
						const own = mineResolver(
							directory,
							handleResolver(directory),
							user,
						);
						for (const entry of todos) {
							const found = await own(entry.view.state.assignees);
							if (found !== undefined) mine.set(entry.stored.todo.id, found);
						}
						todos = todos.filter((entry) => mine.has(entry.stored.todo.id));
					}
				}
				// The counts per type are of the whole scope, whatever the filter.
				const open = new Map<string, number>();
				for (const { stored, view } of todos) {
					const counted = (UNRESOLVED as readonly string[]).includes(
						view.state.status,
					);
					const id = stored.todo.typeId;
					open.set(id, (open.get(id) ?? 0) + (counted ? 1 : 0));
				}
				const types = await Promise.all(
					[...open].map(async ([id, count]) => ({
						id,
						name: await present.typeName(id),
						open: count,
					})),
				);
				const filtered = await filterTodos(
					todos,
					{
						status: input.status,
						assignee: input.assignee ? [input.assignee] : undefined,
						tag: input.tag ? [input.tag] : undefined,
						dueFrom: input.dueFrom || undefined,
						dueTo: input.dueTo || undefined,
						typeIds: input.typeId ? [input.typeId] : undefined,
					},
					directory,
				);
				return {
					people: directory !== undefined,
					types: types.sort((a, b) => a.name.localeCompare(b.name)),
					todos: await Promise.all(
						filtered.sort(byDue).map(async (entry) => {
							const own = mine.get(entry.stored.todo.id);
							const dto = await present.own(entry);
							return own === undefined ? dto : { ...dto, mine: own };
						}),
					),
				};
			},
		});

		ctx.actions.define("get", {
			...declared.get,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const [entry] = await visible(db, [input.id]);
				const directory = { people: people() !== undefined };
				if (entry === undefined) {
					return { places: [], changes: [], ...directory };
				}
				const present = presenter();
				const shown = await present.own(entry);
				const places: PlaceDto[] = [];
				for (const found of entry.view.places) {
					const summary = await ctx.protocols.get(found.protocolId);
					if (summary === undefined) continue;
					const occurrence = entry.view.occurrences.find(
						(other) =>
							other.protocolId === found.protocolId &&
							other.position === found.position,
					);
					// The todo as it stood there: what the reader sees up to that occurrence, with the changes made
					// before its line was written.
					const written = Object.values(occurrence?.written ?? {})
						.toSorted()
						.at(-1);
					const state =
						occurrence === undefined
							? undefined
							: stateOf(
									entry.view.occurrences.slice(
										0,
										entry.view.occurrences.indexOf(occurrence) + 1,
									),
									entry.view.changes.filter(
										(change) => written !== undefined && change.at < written,
									),
								);
					places.push({
						protocolId: found.protocolId,
						slug: summary.slug,
						title: summary.title ?? summary.slug,
						typeName: await present.typeName(summary.typeId),
						date: summary.date.toString().slice(0, 10),
						draft: found.draft,
						kind: found.kind as PlaceDto["kind"],
						internal: found.access === "internal",
						...(found.agendaTitle === null || found.agendaTitle === ""
							? {}
							: { agendaTitle: found.agendaTitle }),
						...(found.agendaAnchor === null
							? {}
							: { agendaAnchor: found.agendaAnchor }),
						...(state === undefined
							? {}
							: {
									status: state.status,
									assignees: await present.assignees(state.assignees),
								}),
					});
				}
				const zone = await ctx.time.getTimezone();
				const describe = async (change: ChangeRow): Promise<ChangeDto> => {
					const { assignees, ...values } = change.values;
					// Whoever may read the todo may read who changed it, as with the author of a line.
					const by =
						change.userId === null
							? undefined
							: await ctx.asSystem(() => ctx.users.get(change.userId!));
					return {
						...values,
						...(assignees === undefined
							? {}
							: { assignees: await present.assignees(assignees) }),
						at: Temporal.Instant.from(change.at)
							.toZonedDateTimeISO(zone)
							.toPlainDateTime()
							.toString({ smallestUnit: "minute" }),
						...(by === undefined ? {} : { by: by.name }),
						...(change.pluginId === null ? {} : { plugin: change.pluginId }),
					};
				};
				return {
					todo: shown,
					places,
					changes: await Promise.all(entry.view.changes.map(describe)),
					...directory,
				};
			},
		});

		ctx.actions.define("ofProtocol", {
			...declared.ofProtocol,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const present = presenter();
				const todos = (await visible(db)).filter(({ view }) =>
					view.places.some((found) => found.protocolId === input.protocolId),
				);
				return {
					todos: await Promise.all(todos.sort(byDue).map(present.own)),
				};
			},
		});

		/** The todos of a `todos` block: those of earlier protocols that match its filter. */
		const queryBlock = async (
			db: typeof ctx.db,
			protocolId: string,
			attributes: unknown,
			access: ReadAccess = ctx.access,
		) => {
			const none = { invalid: false, assigneeIgnored: false, todos: [] };
			const parsed = v.safeParse(todosBlock, attributes);
			if (!parsed.success) return { ...none, invalid: true };
			const rights = await rightsFor(access, [protocolId]);
			const summary = await ctx.protocols.get(protocolId);
			if (!rights(protocolId).read || summary === undefined) return none;
			const startsAt = summary.date.toString();
			const { status: statuses, assignee: names, tag, type } = parsed.output;
			const earlier = (await visible(db, undefined, access)).filter(
				({ view }) =>
					view.occurrences.some(
						(found) =>
							found.protocolId !== protocolId && found.startsAt < startsAt,
					),
			);
			let typeIds: string[] | undefined;
			if (type?.length) {
				const wanted = new Set(type.map((name) => name.toLowerCase()));
				const ids = [...new Set(earlier.map((t) => t.stored.todo.typeId))];
				const matched = await Promise.all(
					ids.map(async (id) => {
						const found = await ctx.protocols.getType(id);
						return found && wanted.has(found.shortName.toLowerCase())
							? id
							: undefined;
					}),
				);
				typeIds = matched.filter((id) => id !== undefined);
				// No type of that name owns anything here.
				if (typeIds.length === 0) return none;
			}
			const directory = people();
			const todos = await filterTodos(
				earlier,
				{ status: statuses, assignee: names, tag, typeIds },
				directory,
			);
			return {
				invalid: false,
				assigneeIgnored: directory === undefined && (names?.length ?? 0) > 0,
				todos: await Promise.all(todos.sort(byDue).map(presenter().todo)),
			};
		};

		/**
		 * What every reader of a version of an export may read: the protocols of its own meeting type (their
		 * internal parts only in the internal version) and whatever anyone may read.
		 */
		const exportAccess = (
			typeId: string,
			version: "public" | "internal",
		): ReadAccess => {
			const sameType = async (protocolId: string) =>
				(await ctx.protocols.get(protocolId))?.typeId === typeId;
			return {
				canRead: async (protocolId) =>
					(await sameType(protocolId)) ||
					ctx.asAnonymous(() => ctx.access.canRead(protocolId)),
				canReadInternal: async (protocolId) =>
					version === "internal" && (await sameType(protocolId)),
			};
		};

		// A `todos` block in a PDF shows what it listed when the export was made.
		ctx.hooks.wrap("export.pdf.block", async (next, payload) => {
			if (payload.block !== TODOS_LANG) return next();
			const { invalid, todos } = await queryBlock(
				ctx.db,
				payload.protocolId,
				payload.attributes,
				exportAccess(payload.typeId, payload.version),
			);
			return invalid ? next() : todosHtml(todos);
		});

		ctx.actions.define("query", {
			...declared.query,
			permission: PERMISSION_READ,
			handler: async (input, { db }) =>
				queryBlock(db, input.protocolId, input.attributes),
		});

		// The same list where a protocol is read, with what the reader may see. On the public page these are the
		// todos of public protocols, as in the public PDF.
		ctx.views.define(TODOS_LANG, {
			load: async ({ protocolId, blocks }): Promise<TodosViewData[]> => {
				const linked = await ctx.permissions.allows({
					permission: PERMISSION_READ,
				});
				return Promise.all(
					blocks.map(async ({ attributes }) => {
						const { invalid, todos } = await queryBlock(
							ctx.db,
							protocolId,
							attributes,
						);
						return { invalid, todos, linked };
					}),
				);
			},
		});

		// -- Carry-over -----------------------------------------------------------------------------

		const carried = async (db: typeof ctx.db, protocolId: string) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary === undefined) return [];
			const { carryOver } = v.parse(
				globalSettings,
				await ctx.settings.global.get(),
			);
			const statuses: TodoStatus[] = [
				...(carryOver.open ? (["open"] as const) : []),
				...(carryOver.inProgress ? (["in-progress"] as const) : []),
				...(carryOver.waiting ? (["waiting"] as const) : []),
			];
			const todos = carryCandidates(
				await visible(db),
				{
					id: protocolId,
					typeId: summary.typeId,
					startsAt: summary.date.toString(),
				},
				statuses,
			);
			// Lines already in the text but not compiled yet are not offered again.
			const text = await ctx.protocols.readText(protocolId, {
				version: "internal",
			});
			return todos.filter(
				({ stored }) => !text?.includes(`{#${stored.todo.id}`),
			);
		};

		ctx.actions.define("carryOptions", {
			...declared.carryOptions,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => ({
				agenda: ((await ctx.protocols.readAgenda(input.protocolId)) ?? []).map(
					({ anchor, title }) => ({ anchor, title }),
				),
				count: (await carried(db, input.protocolId)).length,
			}),
		});

		ctx.actions.define("carryOver", {
			...declared.carryOver,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => {
				const agenda = await ctx.protocols.readAgenda(input.protocolId);
				const item = agenda?.find((entry) => entry.anchor === input.anchor);
				if (item === undefined) throw new ActionAbort(m.error_agenda_item);
				const todos = (await carried(db, input.protocolId)).sort(byDue);
				if (todos.length === 0) return { added: 0 };
				await ctx.protocols.appendToItem({
					protocolId: input.protocolId,
					anchor: input.anchor,
					markdown: carryLines(todos, item),
				});
				await ctx.audit.write(db, {
					action: "todos.carried-over",
					subject: input.protocolId,
					data: {
						todos: todos.map((entry) => entry.stored.todo.id),
						anchor: input.anchor,
					},
				});
				return { added: todos.length };
			},
		});

		ctx.actions.define("status", {
			...declared.status,
			permission: PERMISSION_READ,
			handler: async () => ({
				people: people() !== undefined,
				calendar: calendar() !== undefined,
				mail: (await ctx.plugins.get("builtin:mail")?.isConfigured()) ?? false,
			}),
		});

		// -- What other plugins use -----------------------------------------------------------------

		const infoOf = ({ stored, view }: VisibleTodo): TodoInfo => ({
			id: stored.todo.id,
			typeId: stored.todo.typeId,
			...view.state,
			draft: stored.todo.draft,
			createdOn: view.occurrences[0]!.startsAt.slice(0, 10),
			protocolIds: [...new Set(view.places.map((entry) => entry.protocolId))],
		});
		/** The todos that whoever the code acts for sees on the pages: none without the right to open them. */
		const readable = async (db: PluginDb, ids?: readonly string[]) =>
			(await ctx.permissions.allows({ permission: PERMISSION_READ }))
				? visible(db, ids)
				: [];
		const find = async ({ ids, protocolId, ...filter }: TodoQuery) => {
			const todos = (await readable(ctx.db, ids)).filter(
				({ view }) =>
					protocolId === undefined ||
					view.places.some((found) => found.protocolId === protocolId),
			);
			return (await filterTodos(todos, filter, people()))
				.sort(byDue)
				.map(infoOf);
		};
		return exportsFor((caller): TodosExports => {
			const change = (id: string, input: TodoChange) =>
				writes.change(ctx.db, id, input, caller);
			return {
				get: async (id) => (await find({ ids: [id] }))[0],
				list: (query = {}) => find(query),
				create: writes.create,
				change,
				setStatus: (id, status) => change(id, { status }),
				assign: (id, handles) => change(id, { assignees: [...handles] }),
			};
		});
	},
});
