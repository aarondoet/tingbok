import {
	AccessDenied,
	ActionAbort,
	defineServer,
	type I18nKey,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import * as v from "valibot";
import { BLOCK_LANG, isSuppliedUrl } from "./block.ts";
import { registerDatasets } from "./datasets.ts";
import { meetingHtml } from "./pdf.ts";
import { dateText, meetingsIn, protocolSourceKey } from "./model.ts";
import manifest, { globalSettings, typeSettings } from "./manifest.ts";
import {
	type MeetingCalendar,
	type MeetingPorts,
	ensureRecurrences,
	EVENT_SETTINGS,
	meetingUrlOf,
	nextMeetingsOf,
	placeOf,
	upcomingMeetingsOf,
	planPublished,
	pushProtocolEvent,
	reconcileCompiled,
	refreshUpcomingEvents,
	removeProtocolEvent,
	todayOf,
} from "./service.ts";
import { followSchedule, type SchedulePorts } from "./schedule.ts";
import { meeting, MEETING_SEQUENCE, scheduled } from "./schema.ts";
import { m } from "./i18n.gen.js";
import type {
	ApprovalDenial,
	MeetingsExports,
	MinutesApproval,
	UpcomingMeeting,
} from "./types.ts";
import {
	APPROVAL_REFERENCE_MAX,
	type ApprovalPorts,
	checkRepublished,
	followMotions,
	forgetProtocol,
	readApproval,
	refusedMotion,
	setApproval,
	stateOf,
} from "./approval.ts";
import { approvalBadge } from "./badge.ts";

/** Signed-in users see the upcoming meetings of the types they may read. */
const PERMISSION_READ = "builtin:meetings.read";

/** Editors of a protocol set its approval. */
const PERMISSION_EDIT = "core:protocol.edit";

/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";

/** At most this many later protocols are offered as the approving one. */
const APPROVING_CHOICES = 200;

const isoDate = v.pipe(v.string(), v.isoDate());

/** The reference of an approval by circulation, from an editor or a plugin: trimmed, and none when empty. */
const circulationReference = v.optional(
	v.pipe(
		v.string(),
		v.trim(),
		v.maxLength(APPROVAL_REFERENCE_MAX),
		v.transform((text) => (text === "" ? undefined : text)),
	),
);

/** The text of a message another plugin gave as a reason. */
const textOf = (reason: I18nKey) => (reason as unknown as () => string)();

/** An approval as the editors' panel reads it. */
const approvalOutput = v.object({
	state: v.picklist(["unapproved", "approved", "circulation"]),
	date: v.optional(v.string()),
	approvingProtocolId: v.optional(v.string()),
	reference: v.optional(v.string()),
	motionId: v.optional(v.string()),
	stale: v.optional(v.boolean()),
});

/** The job that creates the planned protocols of the recurrences, once a day. */
const RECURRENCE_JOB = "recurrence";

/** The job that rewrites the calendar events of a type's coming protocols, a page at a time. */
const EVENTS_JOB = "type-events";

type EventsJob = { typeId: string; after?: string };

/** The calendar settings of a type, as its form reads and saves them. */
const calendarForm = v.object({
	pushToCalendars: v.boolean(),
	calendarAudience: v.picklist(["readers", "groups"]),
	calendarGroups: v.array(v.string()),
	inviteExpected: v.boolean(),
});

const declared = {
	// The section of the meeting type form: the type's settings. Those for the calendar are left out while
	// `builtin:calendar` does not run, and a save without them keeps what is stored.
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			defaultUrl: v.string(),
			createAtCompile: v.boolean(),
			calendar: v.optional(
				v.object({
					...calendarForm.entries,
					/** The groups on the type's access lists, to choose the audience from. */
					knownGroups: v.array(v.string()),
				}),
			),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			defaultUrl: v.string(),
			createAtCompile: v.boolean(),
			calendar: v.optional(calendarForm),
		}),
		/** Nothing is saved when the URL is not allowed. */
		output: v.object({ invalidUrl: v.boolean() }),
	},
	// The approval panel below a published protocol: its approval and what an editor may choose from.
	approvalForm: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			published: v.boolean(),
			/** The protocol's date: an approval is never earlier. */
			minDate: v.string(),
			approval: approvalOutput,
			/** What a plugin has against the approval that the accepted motion would give. */
			refusal: v.optional(v.string()),
			/** The later protocols of the type the editor may read. */
			protocols: v.array(
				v.object({
					protocolId: v.string(),
					date: v.string(),
					title: v.optional(v.string()),
				}),
			),
			/** The motions of the type raised since; absent without `builtin:motions`. */
			motions: v.optional(
				v.array(v.object({ motionId: v.string(), createdOn: v.string() })),
			),
		}),
	},
	// Sets, changes or clears a published protocol's approval.
	setApproval: {
		input: v.variant("kind", [
			v.object({
				protocolId: v.string(),
				kind: v.literal("meeting"),
				date: isoDate,
				approvingProtocolId: v.optional(v.pipe(v.string(), v.minLength(1))),
			}),
			v.object({
				protocolId: v.string(),
				kind: v.literal("circulation"),
				reference: circulationReference,
			}),
			v.object({
				protocolId: v.string(),
				kind: v.literal("motion"),
				motionId: v.pipe(v.string(), v.regex(/^M-\d+$/)),
			}),
			v.object({ protocolId: v.string(), kind: v.literal("none") }),
		]),
		output: approvalOutput,
	},
	// The card of a protocol: its meetings still to come. Anyone who may read the protocol sees the meeting; the
	// planned protocol's address only goes to readers of its internal parts.
	nextMeetings: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			meetings: v.array(
				v.object({
					meetingId: v.string(),
					date: v.string(),
					title: v.optional(v.string()),
					location: v.optional(v.string()),
					url: v.optional(v.string()),
					protocolId: v.optional(v.string()),
					slug: v.optional(v.string()),
				}),
			),
		}),
	},
	// The dashboard's list: the upcoming meetings of the types the caller may read.
	upcomingMeetings: {
		input: v.object({}),
		output: v.object({
			meetings: v.array(
				v.object({
					meetingId: v.string(),
					date: v.string(),
					title: v.optional(v.string()),
					location: v.optional(v.string()),
					url: v.optional(v.string()),
					protocolId: v.optional(v.string()),
					slug: v.optional(v.string()),
				}),
			),
		}),
	},
};

/** When and where a meeting takes place, as its events name it. */
const place = {
	/** `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
	date: v.string(),
	location: v.optional(v.string()),
};
const plannedEvent = v.object({
	protocolId: v.string(),
	typeId: v.string(),
	...place,
});

/** What `upcoming` takes. */
const upcomingOptions = v.optional(
	v.object({
		typeId: v.optional(v.string()),
		limit: v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(200)),
			50,
		),
	}),
	{},
);

export default defineServer({
	manifest,
	actions: declared,
	setup: async (ctx) => {
		// The calendar is optional: without it meetings are planned and no event is written. Every instance registers
		// the calendar's "Meetings" source kind whenever it starts; users choose whether they receive the meetings of
		// the types they read.
		ctx.plugins.extend("builtin:calendar", (found) =>
			found.registerSourceKind({
				id: "meeting",
				label: m.source_kind_meetings,
				defaultEnabled: true,
			}),
		);
		const calendar = (): MeetingCalendar | undefined =>
			ctx.plugins.get("builtin:calendar");

		const urlPoint = ctx.hooks.defineHook(
			"meeting.url",
			v.object({ protocolId: v.string(), typeId: v.string() }),
		);
		const suppliedUrl: MeetingPorts["suppliedUrl"] = async (input) => {
			const url: unknown = await ctx.hooks.run(urlPoint, input);
			if (url === undefined) return undefined;
			if (typeof url === "string" && isSuppliedUrl(url, ctx.config.baseUrl)) {
				return url;
			}
			ctx.logger.warn(
				{ protocolId: input.protocolId },
				"A plugin supplied an online meeting URL that is not allowed; it is ignored",
			);
			return undefined;
		};

		const settingsOf = async (typeId: string) =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get());

		// The queries of an action run on the action's own connection (the handler's `db`): an action holds that
		// connection in its transaction, so a query on the plugin's pool would wait for a second connection, and
		// two such actions at once would wait for each other (the pool has two).
		const ports = (db: MeetingPorts["db"] = ctx.db): MeetingPorts => {
			const found = calendar();
			return {
				db,
				protocols: ctx.protocols,
				types: ctx.types,
				...(found === undefined ? {} : { calendar: found }),
				expectedPeople: async (typeId) =>
					(await ctx.plugins
						.get("builtin:attendance")
						?.expectedPeople(typeId)) ?? [],
				typeSettings: settingsOf,
				suppliedUrl,
				recurrenceDaysAhead: async () =>
					v.parse(globalSettings, await ctx.settings.global.get())
						.recurrenceDaysAhead,
				timeZone: () => ctx.time.getTimezone(),
				now: () => Temporal.Now.instant(),
			};
		};

		registerDatasets(ctx.datasets, {
			protocol: (protocolId) => ctx.protocols.get(protocolId),
			timeZone: () => ctx.time.getTimezone(),
		});

		// The identity of a meeting block is the next value of the plugin's sequence, written `N-<n>`. The compile
		// asks once for each new block, so every block gets its own number.
		ctx.identity.assign(async (request) => {
			if (request.kind !== "block" || request.lang !== BLOCK_LANG) {
				return undefined;
			}
			// raw-sql: the next value of the plugin's own sequence; Drizzle has no helper for nextval.
			const rows = (await ctx.db.execute(
				sql`SELECT nextval(${MEETING_SEQUENCE}::regclass) AS n`,
			)) as unknown as { n: number | string }[];
			return `N-${Number(rows[0]!.n)}`;
		});

		// The block keeps the meeting in its fields, which core does not print: it only knows the body.
		ctx.hooks.wrap("export.pdf.block", async (next, payload) => {
			const own =
				payload.block === BLOCK_LANG
					? meetingHtml(payload.attributes)
					: undefined;
			return own === undefined ? next() : `${own}${await next()}`;
		});

		// -- What other plugins hear about the meetings still to come --------------------------------------

		const planned = ctx.events.define("meeting.planned", plannedEvent);
		const moved = ctx.events.define(
			"meeting.moved",
			v.object({ ...plannedEvent.entries, from: v.object(place) }),
		);
		const cancelled = ctx.events.define("meeting.cancelled", plannedEvent);
		const schedule = (): SchedulePorts => ({
			db: ctx.db,
			current: async (protocolId) => {
				const summary = await ctx.protocols.get(protocolId);
				if (summary === undefined) return undefined;
				if (summary.status !== "planned") return "started";
				const place = await placeOf(ports(), summary);
				if (place === undefined) return "unreadable";
				const { typeId } = summary;
				return { protocolId, typeId, ...place, date: dateText(place.date) };
			},
			planned: (tx, event) => planned.emit(tx, event),
			moved: (tx, event) => moved.emit(tx, event),
			cancelled: (tx, event) => cancelled.emit(tx, event),
		});
		const follow = ({ protocolId }: { protocolId?: string }) =>
			protocolId === undefined
				? undefined
				: followSchedule(schedule(), protocolId);
		const id = "schedule";
		ctx.hooks.after("protocol.create", follow, { id });
		// The date and place of a planned protocol are only in its text, so each change of the text is looked at.
		ctx.hooks.after(
			"document.indexed",
			async ({ protocolId }) => {
				if ((await ctx.protocols.get(protocolId))?.status === "planned") {
					await follow({ protocolId });
				}
			},
			{ id },
		);
		ctx.hooks.after("protocol.status-change", follow, { id });
		ctx.hooks.after("protocol.delete", follow, { id });

		// Every compile and publish reads the meeting blocks of the public text, which holds them all: a meeting block
		// in an internal part is refused by the nesting rules.
		// The public version of a draft is its current text with the internal scopes redacted: a meeting inside an
		// internal scope is never planned, and a draft's public meetings are the ones it names.
		ctx.hooks.after("protocol.compiled", async ({ protocolId, typeId }) => {
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "public",
			});
			if (tree === undefined) return;
			await reconcileCompiled(ports(), {
				protocolId,
				typeId,
				tree,
				meetings: meetingsIn(tree),
			});
		});
		ctx.hooks.after("protocol.publish", async ({ protocolId, typeId }) => {
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "public",
			});
			if (tree !== undefined) {
				await planPublished(ports(), {
					protocolId,
					typeId,
					meetings: meetingsIn(tree),
				});
			}
			await pushProtocolEvent(ports(), protocolId);
		});
		ctx.hooks.after("protocol.create", async ({ protocolId }) => {
			if (protocolId !== undefined)
				await pushProtocolEvent(ports(), protocolId);
		});
		ctx.hooks.after("protocol.update-meta", async ({ protocolId }) => {
			await pushProtocolEvent(ports(), protocolId);
		});
		// The host reports no changed start of a planned protocol; the plugin's own event does.
		ctx.hooks.after("builtin:meetings/meeting.moved", ({ protocolId }) =>
			pushProtocolEvent(ports(), protocolId),
		);
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await removeProtocolEvent(ports(), protocolId);
		});

		// The recurrences: a keyed job that creates the planned protocols of the next days and runs again tomorrow.
		// The job queue starts after the plugins' setup, so the chain starts when the plugin is enabled.
		ctx.jobs.define(RECURRENCE_JOB, async () => {
			await ensureRecurrences(ports());
			await ctx.jobs.enqueue(
				RECURRENCE_JOB,
				{},
				{
					key: RECURRENCE_JOB,
					startAfter: Temporal.Now.instant().add({ hours: 24 }),
				},
			);
		});
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId !== ctx.id) return;
			await ctx.jobs.enqueue(RECURRENCE_JOB, {}, { key: RECURRENCE_JOB });
		});

		// The events follow the type's name, its settings and its readers: a change rewrites those of the protocols
		// from today on. The hook comes after the change is stored, and each page reads them when it runs, so a
		// change made while a page waits needs no second one: the key holds the page.
		const refreshEvents = async (job: EventsJob) => {
			await ctx.jobs.enqueue(EVENTS_JOB, job, {
				key: `${job.typeId}:${job.after ?? ""}`,
			});
		};
		ctx.jobs.define<EventsJob>(EVENTS_JOB, async (job) => {
			const after = await refreshUpcomingEvents(ports(), job);
			if (after !== undefined) {
				await refreshEvents({ typeId: job.typeId, after });
			}
		});
		ctx.hooks.after("settings.changed", async (change) => {
			if (change.pluginId !== ctx.id || change.scope !== "meetingType") return;
			if (!change.changed.some((key) => EVENT_SETTINGS.includes(key))) return;
			await refreshEvents({ typeId: change.scopeId! });
		});
		// The people who are expected at the meetings of a type are invited to them.
		ctx.hooks.after("builtin:attendance/expected.changed", ({ typeId }) =>
			refreshEvents({ typeId }),
		);
		ctx.hooks.after("type.access-changed", ({ typeId }) =>
			refreshEvents({ typeId }),
		);
		// A meeting without a title of its own is named after its type. The hook does not say what was saved; the
		// events that stay the same are left alone.
		ctx.hooks.after("type.save", ({ typeId }) => refreshEvents({ typeId }));

		// -- The approval of the minutes ----------------------------------------------------------------

		const approvalChanged = ctx.events.define(
			"protocol.approval-changed",
			v.object({
				protocolId: v.string(),
				state: v.picklist(["approved", "circulation", "stale", "unapproved"]),
				date: v.optional(v.string()),
				approvingProtocolId: v.optional(v.string()),
			}),
		);
		const beforeApprove = ctx.hooks.defineHook(
			"protocol.before-approve",
			v.object({
				protocolId: v.string(),
				by: v.picklist(["user", "plugin", "motion"]),
				kind: v.picklist(["meeting", "circulation"]),
				date: v.optional(v.string()),
				approvingProtocolId: v.optional(v.string()),
				motionId: v.optional(v.string()),
			}),
		);
		const approvals = (db: ApprovalPorts["db"] = ctx.db): ApprovalPorts => ({
			db,
			publicText: (protocolId) =>
				ctx.protocols.readText(protocolId, { version: "public" }),
			motions: () => ctx.plugins.get("builtin:motions"),
			refusalOf: async (request) => {
				const [denial] = (await ctx.hooks.run(
					beforeApprove as never,
					request as never,
				)) as unknown as ApprovalDenial[];
				return denial;
			},
			emit: (tx, event) => approvalChanged.emit(tx, event),
			audit: (tx, entry) => ctx.audit.write(tx, entry),
		});

		/** The protocol, which must be published to be approved. */
		const published = async (protocolId: string) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary?.status !== "published") {
				throw new ActionAbort(m.approval_error_not_published);
			}
			return summary;
		};
		const dateOf = (date: { toString(): string }) =>
			date.toString().slice(0, 10);

		/** Why an editor's approval of a published protocol is refused, if it is. */
		const refusalOf = async (
			input: v.InferOutput<typeof declared.setApproval.input>,
			summary: { id: string; typeId: string; date: { toString(): string } },
		) => {
			const minDate = dateOf(summary.date);
			if (input.kind === "motion") {
				const choices =
					(await ctx.plugins
						.get("builtin:motions")
						?.motionsOfType({ typeId: summary.typeId, from: minDate })) ?? [];
				return choices.some((choice) => choice.motionId === input.motionId)
					? undefined
					: m.approval_error_motion;
			}
			if (input.kind !== "meeting") return undefined;
			if (input.date < minDate) return m.approval_error_date_before;
			const approving = input.approvingProtocolId;
			if (approving === undefined) return undefined;
			const other = await ctx.protocols.get(approving);
			const valid =
				other !== undefined &&
				other.id !== summary.id &&
				other.typeId === summary.typeId &&
				other.status !== "planned" &&
				dateOf(other.date) >= minDate &&
				(await ctx.access.canRead(other.id));
			return valid ? undefined : m.approval_error_protocol;
		};

		ctx.hooks.after(
			"protocol.publish",
			async ({ protocolId }) => {
				await checkRepublished(approvals(), protocolId);
			},
			{ id: "approval-republished" },
		);
		ctx.hooks.after(
			"protocol.delete",
			async ({ protocolId }) => {
				await forgetProtocol(approvals(), protocolId);
			},
			{ id: "approval-deleted" },
		);
		ctx.hooks.after("builtin:motions/motion.changed", async ({ motionIds }) => {
			await followMotions(approvals(), motionIds);
		});
		ctx.hooks.after("builtin:motions/motion.deleted", async ({ motionId }) => {
			await followMotions(approvals(), [motionId]);
		});

		// The badge of a published protocol, for everyone who may read it: the state and the date, never the
		// reference text. Core links the approving protocol only for readers who may read it.
		ctx.hooks.collect("protocol.badges", async ({ protocolId }) => {
			const summary = await ctx.protocols.get(protocolId);
			if (summary?.status !== "published") return undefined;
			return [approvalBadge(stateOf(await readApproval(ctx.db, protocolId)))];
		});

		ctx.actions.define("approvalForm", {
			...declared.approvalForm,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId }, { db }) => {
				const summary = await ctx.protocols.get(protocolId);
				// The host checked the protocol exists before the permission.
				const minDate = dateOf(summary!.date);
				const found = await ctx.protocols.find({
					typeId: summary!.typeId,
					dateFrom: Temporal.PlainDate.from(minDate),
					limit: APPROVING_CHOICES,
				});
				const protocols = [];
				for (const other of found.protocols) {
					if (other.id === protocolId || other.status === "planned") continue;
					protocols.push({
						protocolId: other.id,
						date: dateOf(other.date),
						...(other.title === undefined ? {} : { title: other.title }),
					});
				}
				const motions = await ctx.plugins
					.get("builtin:motions")
					?.motionsOfType({ typeId: summary!.typeId, from: minDate });
				const row = await readApproval(db, protocolId);
				const refused = await refusedMotion(approvals(db), protocolId, row);
				return {
					published: summary!.status === "published",
					minDate,
					// The reference text goes to editors only, which this action requires.
					approval: stateOf(row),
					...(refused === undefined ? {} : { refusal: textOf(refused.reason) }),
					protocols,
					...(motions === undefined ? {} : { motions }),
				};
			},
		});

		ctx.actions.define("setApproval", {
			...declared.setApproval,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => {
				const summary = await published(input.protocolId);
				const refusal = await refusalOf(input, summary);
				if (refusal !== undefined) throw new ActionAbort(refusal);
				const { protocolId, ...change } = input;
				return setApproval(approvals(db), db, {
					protocolId,
					change,
					by: "user",
				});
			},
		});

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => {
				const { defaultUrl, createAtCompile, ...forCalendar } =
					await settingsOf(typeId);
				if (calendar() === undefined) return { defaultUrl, createAtCompile };
				// The host checked that the type exists before the permission, and that the caller manages it: the
				// groups of its access lists are theirs to see.
				const { groups } = (await ctx.asSystem(() =>
					ctx.types.readers(typeId),
				))!;
				return {
					defaultUrl,
					createAtCompile,
					calendar: { ...forCalendar, knownGroups: groups },
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, calendar: forCalendar, ...rest }, { db }) => {
				const url = v.safeParse(
					typeSettings.entries.defaultUrl,
					rest.defaultUrl,
				);
				if (!url.success) return { invalidUrl: true };
				await ctx.settings
					.type(typeId)
					.set({ ...rest, defaultUrl: url.output, ...forCalendar });
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return { invalidUrl: false };
			},
		});

		// The API of other plugins; `builtin:mail` reads the online meeting URL for the ICS of an invitation.
		const exported: MeetingsExports = {
			approvalOf: async (protocolId): Promise<MinutesApproval | undefined> => {
				const summary = await ctx.protocols.get(protocolId);
				if (summary?.status !== "published") return undefined;
				const state = stateOf(await readApproval(ctx.db, protocolId));
				if (await ctx.access.canEdit(protocolId)) return state;
				// A reader knows what the badge shows.
				const { state: is } = state;
				if (is === "unapproved") return { state: is };
				if (is === "circulation") return { state: is, stale: state.stale };
				const { date, stale, approvingProtocolId } = state;
				return {
					state: is,
					date,
					stale,
					...(approvingProtocolId !== undefined &&
					(await ctx.access.canRead(approvingProtocolId))
						? { approvingProtocolId }
						: {}),
				};
			},
			upcoming: async (options): Promise<UpcomingMeeting[]> => {
				const { typeId, limit } = v.parse(upcomingOptions, options);
				const today = await todayOf(ports());
				const { protocols } = await ctx.protocols.find({
					...(typeId === undefined ? {} : { typeId }),
					limit,
					status: "planned",
					dateFrom: today,
				});
				// The host lists a planned protocol under its first date: these are the ones that were moved since.
				const followed = await ctx.db
					.select({ id: scheduled.protocolId })
					.from(scheduled)
					.where(
						and(
							gte(scheduled.date, today.toString()),
							typeId === undefined ? undefined : eq(scheduled.typeId, typeId),
						),
					);
				const known = new Set(protocols.map((protocol) => protocol.id));
				const moved = await Promise.all(
					followed
						.filter((row) => !known.has(row.id))
						.map((row) => ctx.protocols.get(row.id)),
				);
				const meetings = await Promise.all(
					[...protocols, ...moved]
						.filter((protocol) => protocol?.status === "planned")
						.map(async (protocol) => ({
							protocol: protocol!,
							...((await placeOf(ports(), protocol!)) ?? {
								date: protocol!.date,
							}),
						})),
				);
				const coming = meetings
					.map((found) => ({ ...found, date: dateText(found.date) }))
					.filter(({ date }) => date >= today.toString())
					.sort((a, b) => a.date.localeCompare(b.date))
					.slice(0, limit);
				const links = await ctx.db
					.select({ id: meeting.plannedProtocolId, title: meeting.title })
					.from(meeting)
					.where(
						inArray(
							meeting.plannedProtocolId,
							coming.map(({ protocol }) => protocol.id),
						),
					);
				const titles = new Map(links.map((link) => [link.id, link.title]));
				return Promise.all(
					coming.map(async ({ protocol, ...place }) => {
						const title = titles.get(protocol.id);
						const url = await exported.meetingUrlOf(protocol.id);
						return {
							protocolId: protocol.id,
							slug: protocol.slug,
							typeId: protocol.typeId,
							...place,
							...(title == null ? {} : { title }),
							...(url === undefined ? {} : { url }),
						};
					}),
				);
			},
			repliesOf: async (protocolId) => {
				if (!(await ctx.access.canReadInternal(protocolId))) return [];
				const attendees = await ctx.asSystem(
					async () =>
						(await calendar()?.attendeesOf(protocolSourceKey(protocolId))) ??
						[],
				);
				return attendees.flatMap(({ personId, reply }) =>
					personId === undefined
						? []
						: [{ personId, ...(reply === undefined ? {} : { reply }) }],
				);
			},
			meetingUrlOf: async (protocolId: string) =>
				(await ctx.access.canReadInternal(protocolId))
					? meetingUrlOf(ports(), protocolId)
					: undefined,
			// What a circulation plugin calls when a resolution by circulation approved the minutes.
			approveByCirculation: async (protocolId, given) => {
				// The same check as the action's: a reference that is too long throws.
				const reference = v.parse(circulationReference, given);
				const summary = await ctx.protocols.get(protocolId);
				if (summary?.status !== "published") return { approved: false };
				if (!(await ctx.access.canEdit(protocolId))) throw new AccessDenied();
				await ctx.db.transaction((tx) =>
					setApproval(approvals(tx), tx, {
						protocolId,
						by: "plugin",
						change: {
							kind: "circulation",
							...(reference === undefined ? {} : { reference }),
						},
					}),
				);
				return { approved: true };
			},
		};

		// The types the caller may read decide the meetings: anonymous callers and tokens read no type.
		ctx.actions.define("upcomingMeetings", {
			...declared.upcomingMeetings,
			permission: PERMISSION_READ,
			handler: async (_input, { db }) => {
				const types = await ctx.types.readable();
				const meetings = await upcomingMeetingsOf(
					ports(db),
					types.map((type) => type.id),
				);
				const listed = [];
				for (const { plannedProtocolId, slug, url, ...rest } of meetings) {
					const internal = await ctx.access.canReadInternal(plannedProtocolId);
					// The address and the online meeting URL go to readers of internal parts only.
					listed.push(
						internal
							? {
									...rest,
									...(url === undefined ? {} : { url }),
									protocolId: plannedProtocolId,
									slug,
								}
							: rest,
					);
				}
				return { meetings: listed };
			},
		});

		ctx.actions.define("nextMeetings", {
			...declared.nextMeetings,
			permission: "core:protocol.read",
			protocol: "protocolId",
			handler: async (input, { db }) => {
				const internal = await ctx.access.canReadInternal(input.protocolId);
				// The text the reader has names the meeting. The planned protocol, which not every reader of that
				// text may open, only says that the meeting is still to come.
				const meetings = await ctx.asSystem(() =>
					nextMeetingsOf(ports(db), input.protocolId),
				);
				return {
					meetings: meetings.map(({ plannedProtocolId, slug, url, ...rest }) =>
						internal
							? {
									...rest,
									...(url === undefined ? {} : { url }),
									protocolId: plannedProtocolId,
									slug,
								}
							: rest,
					),
				};
			},
		});

		return exported;
	},
});
