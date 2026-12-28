import {
	AccessDenied,
	ActionAbort,
	createProviders,
	defineServer,
	exportsFor,
	HookAbort,
	type PluginDb,
	type PluginId,
	type ProtocolSummary,
	requireSystem,
	type TimezoneContext,
	type ViewRequest,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import * as v from "valibot";
import {
	type AccountEnv,
	type AccountOwner,
	calendarsFor,
	deleteAccount,
	listAccounts,
	saveAccount,
	setCalendarFlags,
	typedAccount,
} from "./accounts.ts";
import { caldavProvider } from "./caldav.ts";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import {
	BLOCK_LANG,
	blockData,
	captureBody,
	sharedIdsOf,
	windowOf,
} from "./block.ts";
import { buildICS } from "./ics.ts";
import {
	attendeeOfToken,
	type AttendeeRow,
	attendeesOf,
	forgetAttendee,
	type InvitedPeople,
	inviteesOf,
	isAddress,
	mergeAttendees,
	invitedByCreator,
	namedAttendees,
	same,
	storeReply,
} from "./attendees.ts";
import { runInvitations, whenParts } from "./invitations.ts";
import {
	dateDetailsOf,
	detailsOf,
	payloadOf,
	type StoredPayload,
} from "./payload.ts";
import { reaches, upcomingDates } from "./series.ts";
import { type Selection, selected } from "./change.ts";
import { wallClockOf, wallClockText } from "./values.ts";
import { listEventsFor } from "./listing.ts";
import {
	cancelOwn,
	changeOwn,
	createOwn,
	dropEnded,
	invitationFor,
	inviteeOf,
	isAhead,
	listInvitations,
	listOwn,
	ownEvent,
	type SourceRecord,
	type ViewEnv,
} from "./own.ts";
import { pullKeyOf, runPull, type PullEnv } from "./pull.ts";
import {
	type FeedEnv,
	feedBody,
	feedStatusOf,
	feedUrlsOf,
	matchesEtag,
	rotateFeedToken,
	sourceKeyOfPath,
	tokenOfFile,
	turnOffFeedToken,
	userOfToken,
} from "./feed.ts";
import { createKindRegistry, kindChoicesOf, saveKindChoice } from "./kinds.ts";
import manifest, {
	globalSettings,
	REMOVE_MODES,
	typeSettings,
} from "./manifest.ts";
import {
	account,
	calendar,
	kindSetting,
	link,
	REPLIES,
	signIn,
	sourceEvent,
} from "./schema.ts";
import { runPush } from "./push.ts";
import { CALDAV, calendarsAt, type ProviderEnv } from "./providers.ts";
import { finishSignIn, startSignIn } from "./sign-in.ts";
import {
	newId,
	OWN_KIND,
	parseSourceKey,
	type ReconcileBatch,
	reconcileBatch,
	removeSource,
	type SourceEnv,
	upsertSource,
} from "./source.ts";
import type {
	CalendarAudience,
	CalendarBeforeWrite,
	CalendarEventInput,
	CalendarEventPatch,
	CalendarEventSelection,
	CalendarExports,
	CalendarInvitee,
	CalendarProvider,
	EventsViewData,
	NewCalendarEvent,
} from "./types.ts";

/** The actor the host passes to an action or a job's caller (a user, a token, the system or nobody). */
type Actor = { kind: "user" | "token" | "system" | "anonymous"; id?: string };

const PERMISSION_READ = "builtin:calendar.read";
const PERMISSION_CREATE = "builtin:calendar.create-event";
const PERMISSION_MANAGE = "builtin:calendar.manage";
/** The link of an invitation says who answers, so anybody who has it may. */
const PERMISSION_REPLY = "builtin:calendar.reply";
const PERMISSION_SHARED_NAMES = "builtin:calendar.shared-names";
/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";
const PLUGIN_ID = "builtin:calendar" as PluginId;
/** The dates of a series the form offers to change. */
const DATES_OFFERED = 100;
/** The most dates `listDates` answers. */
const MAX_DATES_LISTED = 200;

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const label = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100));
/** The fields of an account, as its service asks for them. */
const accountFields = v.record(
	v.pipe(v.string(), v.maxLength(64)),
	v.pipe(v.string(), v.maxLength(4096)),
);
const providerKey = v.pipe(v.string(), v.maxLength(200));
const kindKey = v.pipe(v.string(), v.regex(/^[^/]+\/[a-z][a-z0-9_-]*$/));

const calendarView = v.object({
	id: v.string(),
	displayName: v.string(),
	href: v.string(),
	pull: v.boolean(),
	push: v.boolean(),
	isDefault: v.boolean(),
});

const accountViewSchema = v.object({
	id: v.string(),
	scope: v.picklist(["user", "shared"]),
	provider: v.string(),
	available: v.boolean(),
	label: v.string(),
	values: v.array(v.object({ id: v.string(), value: v.string() })),
	calendars: v.array(calendarView),
});

/** An account as the form sends it. Without `id` it is a new one, and `provider` is its service. */
const accountInput = v.object({
	id: v.optional(id),
	provider: providerKey,
	label,
	fields: accountFields,
});

const wallClockInput = v.pipe(v.string(), v.minLength(10), v.maxLength(19));

/** An event, as the user writes it: a date (all day) or a date and time, with an optional end and details. */
const typedFields = {
	title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
	start: wallClockInput,
	end: v.optional(wallClockInput),
	allDay: v.boolean(),
	location: v.optional(v.pipe(v.string(), v.maxLength(300))),
	description: v.optional(v.pipe(v.string(), v.maxLength(5000))),
	/** An RFC 5545 `RRULE`, for an event that repeats. */
	rule: v.optional(v.pipe(v.string(), v.maxLength(500))),
	/** Who is invited: people, everybody in a people group now, and addresses. */
	people: v.optional(v.pipe(v.array(id), v.maxLength(200))),
	groups: v.optional(v.pipe(v.array(id), v.maxLength(20))),
	addresses: v.optional(
		v.pipe(
			v.array(
				v.object({
					address: v.pipe(v.string(), v.maxLength(254)),
					name: v.optional(v.pipe(v.string(), v.maxLength(100))),
				}),
			),
			v.maxLength(50),
		),
	),
};
const eventInput = v.object({ calendarId: id, ...typedFields });

/** The dates of an event that a change is about; `at` names one by the start its rule gives. */
const selectionInput = {
	sourceKey: v.pipe(v.string(), v.maxLength(200)),
	scope: v.optional(v.picklist(["this", "following", "all"]), "all"),
	at: v.optional(wallClockInput),
};

const reply = v.picklist(REPLIES);
const token = v.pipe(v.string(), v.minLength(1), v.maxLength(100));

const attendeeView = v.object({
	id: v.string(),
	personId: v.optional(v.string()),
	name: v.string(),
	reply: v.optional(reply),
});

const eventView = {
	sourceKey: v.string(),
	title: v.string(),
	start: v.string(),
	end: v.optional(v.string()),
	allDay: v.boolean(),
	/** How a series repeats; its times are those of its next date. */
	repeats: v.optional(v.string()),
	location: v.optional(v.string()),
	attendees: v.array(attendeeView),
};

const wallClock = v.union([
	v.instance(Temporal.PlainDate),
	v.instance(Temporal.PlainDateTime),
]);

/** What one date of an event says. */
const dateFields = {
	title: v.pipe(v.string(), v.trim(), v.minLength(1)),
	start: wallClock,
	end: v.optional(wallClock),
	description: v.optional(v.string()),
	location: v.optional(v.string()),
	url: v.optional(v.string()),
	status: v.optional(v.picklist(["confirmed", "tentative", "cancelled"])),
	reminders: v.optional(v.array(v.object({ minutesBefore: v.number() }))),
};

/** An event as `event.before-write` shows it, and as its handlers' changes must leave it. */
const beforeWriteSchema = v.object({
	sender: v.custom<PluginId>((value) => typeof value === "string"),
	sourceKey: v.optional(v.string()),
	audience: v.optional(
		v.object({
			users: v.optional(v.array(v.string())),
			groups: v.optional(v.array(v.string())),
			everyone: v.optional(v.boolean()),
			sharedCalendar: v.optional(v.boolean()),
		}),
	),
	calendarId: v.optional(v.string()),
	createdBy: v.optional(v.string()),
	context: v.optional(v.custom<TimezoneContext>((value) => value !== null)),
	recurrence: v.optional(
		v.object({
			rule: v.string(),
			exceptions: v.optional(
				v.array(
					v.object({
						at: wallClock,
						event: v.optional(v.object(dateFields)),
					}),
				),
			),
		}),
	),
	...dateFields,
	attendees: v.optional(
		v.array(
			v.union([
				v.object({ personId: v.string() }),
				v.object({ address: v.string(), name: v.optional(v.string()) }),
			]),
		),
	),
});

/** One event occurrence, as the reader sees it (see `EventOccurrence` in listing.ts). */
const occurrenceSchema = v.object({
	id: v.string(),
	calendarId: v.string(),
	href: v.string(),
	title: v.string(),
	start: v.string(),
	end: v.optional(v.string()),
	allDay: v.boolean(),
	startsAt: v.string(),
	endsAt: v.string(),
	calendar: v.object({
		id: v.string(),
		name: v.string(),
		scope: v.picklist(["user", "shared"]),
	}),
	flagged: v.boolean(),
});

const declared = {
	calendars: {
		input: v.object({}),
		output: v.array(
			v.object({
				id: v.string(),
				accountId: v.string(),
				displayName: v.string(),
				scope: v.picklist(["user", "shared"]),
				pull: v.boolean(),
				push: v.boolean(),
				isDefault: v.boolean(),
			}),
		),
	},
	accounts: {
		input: v.object({}),
		output: v.array(accountViewSchema),
	},
	// The services an account can be at, with what their form asks for.
	services: {
		input: v.object({}),
		output: v.array(
			v.object({
				key: v.string(),
				label: v.string(),
				signIn: v.boolean(),
				fields: v.array(
					v.object({
						id: v.string(),
						label: v.string(),
						hint: v.optional(v.string()),
						type: v.picklist(["text", "url", "secret"]),
						required: v.boolean(),
					}),
				),
			}),
		),
	},
	testAccount: {
		input: v.omit(accountInput, ["label"]),
		output: v.object({
			calendars: v.array(
				v.object({ href: v.string(), displayName: v.string() }),
			),
		}),
	},
	saveAccount: {
		input: accountInput,
		output: accountViewSchema,
	},
	// The address of the service's page, where the account is connected.
	signIn: {
		input: accountInput,
		output: v.object({ url: v.string() }),
	},
	signInShared: {
		input: accountInput,
		output: v.object({ url: v.string() }),
	},
	deleteAccount: {
		input: v.object({ id }),
		output: v.object({}),
	},
	setCalendar: {
		input: v.object({
			calendarId: id,
			pull: v.optional(v.boolean()),
			push: v.optional(v.boolean()),
			isDefault: v.optional(v.boolean()),
		}),
		output: calendarView,
	},
	sharedAccounts: {
		input: v.object({}),
		output: v.array(accountViewSchema),
	},
	sharedCalendarNames: {
		input: v.object({}),
		output: v.array(
			v.object({ id: v.string(), displayName: v.string(), push: v.boolean() }),
		),
	},
	// The section of the meeting type form: the type's shared calendar, an empty text for none.
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({ sharedCalendarId: v.string() }),
	},
	saveTypeSettings: {
		input: v.object({ typeId: v.string(), sharedCalendarId: v.string() }),
		output: v.object({}),
	},
	testSharedAccount: {
		input: v.omit(accountInput, ["label"]),
		output: v.object({
			calendars: v.array(
				v.object({ href: v.string(), displayName: v.string() }),
			),
		}),
	},
	saveSharedAccount: {
		input: accountInput,
		output: accountViewSchema,
	},
	deleteSharedAccount: {
		input: v.object({ id }),
		output: v.object({}),
	},
	settings: {
		input: v.object({}),
		output: v.object({
			removeMode: v.picklist(REMOVE_MODES),
		}),
	},
	saveSettings: {
		input: v.object({
			removeMode: v.picklist(REMOVE_MODES),
		}),
		output: v.object({}),
	},
	sourceKinds: {
		input: v.object({}),
		output: v.array(
			v.object({
				key: v.string(),
				pluginId: v.string(),
				label: v.string(),
				defaultEnabled: v.boolean(),
				enabled: v.boolean(),
				calendarId: v.optional(v.string()),
			}),
		),
	},
	saveSourceKind: {
		input: v.object({
			key: kindKey,
			enabled: v.boolean(),
			calendarId: v.optional(id),
		}),
		output: v.object({}),
	},
	createEvent: {
		input: eventInput,
		output: v.object({ href: v.string() }),
	},
	createSharedEvent: {
		input: eventInput,
		output: v.object({ href: v.string() }),
	},
	// The invitations of the user and the events they created, as far as they are not over.
	invitations: {
		input: v.object({}),
		output: v.object({
			invited: v.array(
				v.object({ ...eventView, id: v.string(), reply: v.optional(reply) }),
			),
			created: v.array(
				v.object({ ...eventView, calendarName: v.optional(v.string()) }),
			),
		}),
	},
	// An event the user created, to change it: what the chosen dates say now, at the times of the event's own zone.
	ownEvent: {
		input: v.object(selectionInput),
		output: v.object({
			/** The version, for `changeEvent`. */
			revision: v.number(),
			title: v.string(),
			start: v.string(),
			end: v.optional(v.string()),
			allDay: v.boolean(),
			location: v.optional(v.string()),
			description: v.optional(v.string()),
			rule: v.optional(v.string()),
			/** The zone of the times, when it is not the user's. */
			timeZone: v.optional(v.string()),
			attendees: v.array(v.object({ id: v.string(), name: v.string() })),
			/** The next dates of a series: their name (`at`), and when they start. */
			dates: v.array(v.object({ at: v.string(), start: v.string() })),
		}),
	},
	// Everything the form says replaces what the chosen dates said. `attendees` are the invited who stay.
	changeEvent: {
		input: v.object({
			...selectionInput,
			...typedFields,
			revision: v.number(),
			attendees: v.optional(v.pipe(v.array(id), v.maxLength(1000))),
		}),
		output: v.object({ sourceKey: v.string() }),
	},
	cancelEvent: {
		input: v.object(selectionInput),
		output: v.object({}),
	},
	reply: {
		input: v.object({ id, reply }),
		output: v.object({}),
	},
	// What the link of an invitation shows, without signing in.
	invitation: {
		input: v.looseObject({ token: v.optional(token) }),
		output: v.object({
			/** `over` for an event that took place or was cancelled, `gone` for a link that leads to nothing. */
			state: v.picklist(["open", "over", "gone"]),
			title: v.optional(v.string()),
			when: v.optional(v.string()),
			repeats: v.optional(v.string()),
			/** The dates of a series that are left out or changed, as text. */
			differing: v.array(v.string()),
			location: v.optional(v.string()),
			url: v.optional(v.string()),
			description: v.optional(v.string()),
			name: v.optional(v.string()),
			reply: v.optional(reply),
			attendees: v.array(attendeeView),
		}),
	},
	blockEvents: {
		input: v.object({
			protocolId: id,
			attributes: v.record(v.string(), v.unknown()),
		}),
		output: v.object({
			// `captured`: the protocol is saved or published, so the block shows its captured list instead.
			mode: v.picklist(["live", "captured"]),
			events: v.array(occurrenceSchema),
			// The shared calendars the user may add an event to from the block.
			addable: v.array(v.object({ id: v.string(), name: v.string() })),
		}),
	},
	captureNow: {
		input: v.object({ protocolId: id }),
		output: v.object({}),
	},
	resyncAll: {
		input: v.object({}),
		output: v.object({}),
	},
	events: {
		input: v.object({
			days: v.optional(
				v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(90)),
				30,
			),
		}),
		output: v.array(occurrenceSchema),
	},
	feedStatus: {
		input: v.object({}),
		output: v.object({
			active: v.boolean(),
			createdAt: v.optional(v.string()),
		}),
	},
	rotateFeed: {
		input: v.object({}),
		// The token is shown once: these are the only answers that carry it.
		output: v.object({ url: v.string(), webcalUrl: v.string() }),
	},
	turnOffFeed: {
		input: v.object({}),
		output: v.object({}),
	},
};

/** The time zone-free instant of now, as the job and the rows store it. */
const nowInstant = () => Temporal.Now.instant();

/** How long the changes of an event are collected before its attendees are written to. */
const INVITE_DELAY = Temporal.Duration.from({ minutes: 1 });

/** How long answers are collected before the calendars of the attendees show them. */
const REPLY_DELAY = Temporal.Duration.from({ minutes: 10 });

/** How many events with outside addresses somebody may create in an hour: the app writes to each of them. */
const ADDRESS_LIMIT = { limit: 20, windowSeconds: 3600 };

export default defineServer({
	manifest,
	actions: declared,
	pages: { "/reply": { load: "invitation" } },
	setup: (ctx) => {
		const registry = createKindRegistry();
		registry.register(PLUGIN_ID, {
			id: OWN_KIND,
			label: m.kind_invitations,
			defaultEnabled: true,
		});
		const settings = ctx.settings.global;
		const readGlobal = async () =>
			v.parse(globalSettings, await settings.get());
		// The meeting type of a source event: the one its time zone context names, else the type of the protocol it names.
		const typeIdOf = async (
			context: TimezoneContext | null,
		): Promise<string | undefined> => {
			const { typeId, protocolId } = context ?? {};
			if (typeId !== undefined || protocolId === undefined) return typeId;
			return (await ctx.protocols.get(protocolId))?.typeId;
		};
		// The shared calendar a meeting type sends its events to, if one is set.
		const sharedCalendarOfType = async (typeId: string) =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get())
				.sharedCalendarId;
		const sharedCalendarOf = async (context: TimezoneContext | null) => {
			const typeId = await typeIdOf(context);
			return typeId === undefined ? undefined : sharedCalendarOfType(typeId);
		};

		/** The zone of a source event: that of the context its plugin gave, if any. */
		const zoneOfContext = (context: TimezoneContext | null) =>
			ctx.time.getTimezone(context ?? {});

		/** A check that a kind is registered (events of an unknown kind are refused). */
		const kindKnown = (key: string) => registry.get(key) !== undefined;

		const providers = createProviders<CalendarProvider>(ctx.plugins);
		const caldav = caldavProvider((url, init) => ctx.http.fetch(url, init));
		const providerEnv: ProviderEnv = {
			providerOf: (key) =>
				key === CALDAV ? caldav : providers.get(key)?.provider,
			seal: (plaintext, scope) => ctx.secrets.seal(plaintext, scope),
			open: (sealed, scope) => ctx.secrets.open(sealed, scope),
			asSystem: (run) => ctx.asSystem(run),
		};
		const accountEnv: AccountEnv = {
			...providerEnv,
			now: () => nowInstant().toString(),
		};

		registerDatasets(ctx.datasets, {
			...providerEnv,
			zoneOf: zoneOfContext,
			now: nowInstant,
		});

		const beforeWritePoint = ctx.hooks.defineHook(
			"event.before-write",
			beforeWriteSchema,
		);
		/** Shows an event to the other plugins, and answers it after their changes, or the reason of a refusal. */
		const beforeWrite: SourceEnv["beforeWrite"] = async (event) => {
			try {
				// The handlers' changes are checked here: the point itself takes any patch.
				return v.parse(
					beforeWriteSchema,
					await ctx.hooks.run(beforeWritePoint, event),
				) satisfies CalendarBeforeWrite;
			} catch (error) {
				if (error instanceof HookAbort) return { refused: error.reason };
				throw error;
			}
		};

		// The people directory answers the calendar at system level; what a user may see is checked where they ask.
		const directory = () => ctx.plugins.get("builtin:people");
		const people: InvitedPeople = {
			person: (personId) =>
				ctx.asSystem(async () => {
					const found = await directory()?.getPerson({ personId });
					return found === undefined || found.forgotten
						? undefined
						: { personId: found.personId, name: found.displayName };
				}),
			userOf: (personId) =>
				ctx.asSystem(async () => directory()?.userIdOf(personId)),
			personOf: (userId) =>
				ctx.asSystem(
					async () => (await directory()?.personOfUser(userId))?.personId,
				),
			addressesOf: (personIds) =>
				ctx.asSystem(async () => {
					const found = await directory()?.recipientsOf(
						personIds.map((personId) => ({ personId })),
					);
					return new Map(
						(found?.recipients ?? []).map(({ personId, email, locale }) => [
							personId,
							{ address: email, locale },
						]),
					);
				}),
		};
		const attendeeEnv = {
			people,
			seal: providerEnv.seal,
			open: providerEnv.open,
		};

		const sourceEnvWith = (): SourceEnv => ({
			attendees: attendeeEnv,
			inviteQueued: async (tx, sourceKey) => {
				await ctx.hooks.run(invitePoint, { sourceKey }, { tx });
			},
			now: nowInstant,
			baseUrl: ctx.config.baseUrl,
			users: ctx.users,
			sharedCalendarOf: sharedCalendarOf,
			beforeWrite,
			kindDefault: (key) => registry.get(key)?.defaultEnabled === true,
			queued: async (tx, target) => {
				await ctx.hooks.run(queuedPoint, target, { tx });
			},
			reconcileQueued: async (tx, target) => {
				await ctx.hooks.run(reconcilePoint, target, { tx });
			},
		});

		const pushEnv = () => ({
			now: nowInstant,
			baseUrl: ctx.config.baseUrl,
			removeMode: async () => (await readGlobal()).removeMode,
			zoneOf: zoneOfContext,
			people,
			...providerEnv,
		});

		// The outbox point of a task: written in the transaction that queues it; its after handler starts the push.
		const queuedPoint = ctx.hooks.defineHook(
			"task.queued",
			v.object({
				sourceKey: v.string(),
				calendarId: v.string(),
				version: v.number(),
			}),
		);
		ctx.hooks.after(queuedPoint, async (target) => {
			await ctx.jobs.enqueue("push", target, {
				key: `push:${target.sourceKey}:${target.calendarId}:${target.version}`,
			});
		});

		// The outbox point of a reconciliation batch: written in the transaction that queues it; its after handler
		// starts the batch as a job. The key holds the change and the page, so each batch is queued once.
		const reconcilePoint = ctx.hooks.defineHook(
			"source.reconcile",
			v.object({
				sourceKey: v.string(),
				change: v.string(),
				after: v.optional(v.string()),
			}),
		);
		ctx.hooks.after(reconcilePoint, async (batch) => {
			await ctx.jobs.enqueue("reconcile", batch, {
				key: `reconcile:${batch.sourceKey}:${batch.change}:${batch.after ?? ""}`,
			});
		});

		// The outbox point of the mails to the attendees of an event. The job waits a moment, so several changes in a row
		// make one mail.
		const invitePoint = ctx.hooks.defineHook(
			"event.invite",
			v.object({ sourceKey: v.string() }),
		);
		ctx.hooks.after(invitePoint, async ({ sourceKey }) => {
			await ctx.jobs.enqueue(
				"invite",
				{ sourceKey },
				{
					key: `invite:${sourceKey}`,
					startAfter: nowInstant().add(INVITE_DELAY),
				},
			);
		});
		ctx.jobs.define<{ sourceKey: string }>("invite", async ({ sourceKey }) => {
			await runInvitations(
				ctx.db,
				{
					...attendeeEnv,
					now: nowInstant,
					baseUrl: ctx.config.baseUrl,
					zoneOf: zoneOfContext,
					// Mail depends on this plugin through the meetings, so it is asked for only when it is needed.
					mail: () => ctx.plugins.get("builtin:mail"),
					failed: (error, attendeeId) =>
						ctx.logger.warn(
							{ error, attendeeId },
							"An invitation could not be sent",
						),
				},
				sourceKey,
			);
			await dropEnded(ctx.db, sourceKey);
		});

		const replied = ctx.events.define(
			"attendee.replied",
			v.object({
				sourceKey: v.string(),
				personId: v.optional(v.string()),
				reply,
			}),
		);
		ctx.hooks.after("builtin:calendar/attendee.replied", async (answer) => {
			await ctx.jobs.enqueue(
				"reconcile",
				{ sourceKey: answer.sourceKey, change: newId() },
				{
					key: `reconcile:${answer.sourceKey}:replies`,
					startAfter: nowInstant().add(REPLY_DELAY),
				},
			);
		});
		/** Stores an answer and tells the other plugins and, later, the calendars. */
		const answer = async (
			db: PluginDb,
			row: AttendeeRow,
			given: v.InferOutput<typeof reply>,
		) => {
			await db.transaction(async (tx) => {
				if (!(await storeReply(tx, row.id, given, nowInstant().toString()))) {
					return;
				}
				await replied.emit(tx, {
					sourceKey: row.sourceKey,
					...(row.personId === null ? {} : { personId: row.personId }),
					reply: given,
				});
			});
		};
		ctx.hooks.after("builtin:people/person.merged", async (merged) => {
			await mergeAttendees(ctx.db, merged.fromPersonId, merged.intoPersonId);
		});
		ctx.hooks.after("builtin:people/person.forgotten", async (gone) => {
			await forgetAttendee(ctx.db, gone.personId);
		});

		/** The environment of a pull: the account's connection, and the queue of the next pull. */
		const pullEnvWith = (): PullEnv => ({
			now: nowInstant,
			...providerEnv,
			schedule: async (calendarId, at) => {
				await ctx.jobs.enqueue(
					"pull",
					{ calendarId },
					{ key: pullKeyOf(calendarId, at), startAfter: at },
				);
			},
		});
		/** Queues a pull of a calendar now, unless one is queued for this slot already. */
		const refreshNow = async (calendarId: string) => {
			await ctx.jobs.enqueue(
				"pull",
				{ calendarId },
				{ key: pullKeyOf(calendarId, nowInstant()) },
			);
		};
		const listingEnv = () => ({
			now: nowInstant,
			zoneOf: (userId: string | undefined) =>
				ctx.time.getTimezone(userId === undefined ? {} : { userId }),
			refresh: refreshNow,
		});

		/**
		 * The calendar rows of the given IDs when every one of them is a shared calendar; `undefined` when any is
		 * a user's own calendar or unknown (the two are not told apart: a block never names a private calendar).
		 */
		const sharedRowsOf = async (db: PluginDb, calendarIds: string[]) => {
			if (calendarIds.length === 0) return [];
			const rows = await db
				.select({ row: calendar, scope: account.scope })
				.from(calendar)
				.innerJoin(account, eq(account.id, calendar.accountId))
				.where(inArray(calendar.id, calendarIds));
			const shared = rows.filter((item) => item.scope === "shared");
			return shared.length === calendarIds.length ? shared : undefined;
		};

		/** Whom a user may invite: people they can see, and a limited number of times others by their address. */
		const checkInvitees = async (
			userId: string,
			invitees: readonly CalendarInvitee[],
		) => {
			for (const invitee of invitees) {
				if (!("personId" in invitee)) continue;
				if ((await directory()?.getPerson(invitee)) === undefined) {
					throw new ActionAbort(m.error_attendee_unknown);
				}
			}
			if (!invitees.some((invitee) => "address" in invitee)) return;
			const { allowed } = await ctx.rateLimit.consume({
				key: `invite:${userId}`,
				...ADDRESS_LIMIT,
			});
			if (!allowed) throw new ActionAbort(m.error_too_many_invitations);
		};

		/** A calendar that receives events now, and that the user may write to. Without a user it is any such calendar. */
		const targetFor = async (
			db: PluginDb,
			calendarId: string,
			userId: string | undefined,
		) => {
			const [found] = await db
				.select({ target: calendar, owner: account })
				.from(calendar)
				.innerJoin(account, eq(account.id, calendar.accountId))
				.where(eq(calendar.id, calendarId));
			const writable =
				userId === undefined ||
				(await calendarsFor(db, userId, { writable: true })).some(
					(item) => item.id === calendarId,
				);
			if (found === undefined || !found.target.push || !writable) {
				throw new ActionAbort(m.error_calendar_not_found);
			}
			return found;
		};

		/**
		 * Creates an event in a calendar (see `own.ts`), after the other plugins saw it.
		 * A `shared` create takes shared calendars only; the calendar must be one the user may write to. Without a
		 * user (at system level) it is any calendar that receives events.
		 */
		const createEventIn = async (
			db: PluginDb,
			{
				userId,
				sender,
				context = userId === undefined ? {} : { userId },
				scope = "any",
			}: {
				userId: string | undefined;
				sender: PluginId;
				context?: TimezoneContext | undefined;
				scope?: "any" | "shared";
			},
			input: NewCalendarEvent,
		): Promise<{ sourceKey: string; href: string }> => {
			const { target, owner } = await targetFor(db, input.calendarId, userId);
			if (scope === "shared" && owner.scope !== "shared") {
				throw new ActionAbort(m.error_calendar_not_found);
			}
			if (userId !== undefined) {
				await checkInvitees(userId, input.attendees ?? []);
			}
			const shown = await beforeWrite({
				...input,
				sender,
				createdBy: userId,
				context,
			});
			if ("refused" in shown) throw new ActionAbort(shown.refused);
			return createOwn(
				db,
				{ ...sourceEnvWith(), ...providerEnv, zoneOf: zoneOfContext },
				{ event: shown, target, owner, createdBy: userId, context },
			);
		};

		/** An event the user created, or without a user any that somebody created. */
		const ownEventOf = async (
			db: PluginDb,
			sourceKey: string,
			userId: string | undefined,
		): Promise<SourceRecord> => {
			const own = await ownEvent(db, sourceKey, userId);
			if (own === undefined) throw new ActionAbort(m.error_event_unknown);
			return own;
		};

		/** Changes an event the user created (see `changeOwn`), when its calendar takes the change. */
		const changeEventOf = async (
			db: PluginDb,
			{ userId, sender }: { userId: string | undefined; sender: PluginId },
			own: SourceRecord,
			selection: Selection,
			change: CalendarEventPatch,
		) => {
			if (own.calendarId !== null) await targetFor(db, own.calendarId, userId);
			if (userId !== undefined && change.attendees !== undefined) {
				const invited = await inviteesOf(
					people,
					(await attendeesOf(db, own.sourceKey)).map(inviteeOf),
				);
				const listed = await inviteesOf(people, change.attendees);
				await checkInvitees(
					userId,
					listed
						.filter((item) => !invited.some((other) => same(item, other)))
						.map(inviteeOf),
				);
			}
			return changeOwn(db, sourceEnvWith(), { own, selection, change, sender });
		};

		/** Cancels an event the user created, or some dates of it, which its calendar has to take as a change. */
		const cancelEventOf = async (
			db: PluginDb,
			{ userId, sender }: { userId: string | undefined; sender: PluginId },
			own: SourceRecord,
			selection: Selection,
		) => {
			if (selection.scope !== "all" && own.calendarId !== null) {
				await targetFor(db, own.calendarId, userId);
			}
			await cancelOwn(db, sourceEnvWith(), { own, selection, sender });
		};

		/**
		 * Writes the captured list of every calendar block of a protocol that is a draft. A block that names a
		 * calendar which is not shared is refused in one of three ways: `skip` leaves it alone (a save), `veto`
		 * aborts the publish, `fail` throws (the user's "Capture now"). The list is written as a system edit,
		 * and only where it differs from the body, so a repeated capture changes nothing.
		 */
		// An action passes its transaction's `db` (see the meetings plugin): a query on the plugin's pool would wait
		// for a second connection while the transaction holds one.
		const captureBlocks = async (
			protocolId: string,
			refusal: "skip" | "veto" | "fail",
			db: typeof ctx.db = ctx.db,
		): Promise<void> => {
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol === undefined || protocol.status !== "draft") return;
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "public",
			});
			if (tree === undefined) return;
			const typeShared = await sharedCalendarOf({ typeId: protocol.typeId });
			const zone = await ctx.time.getTimezone({
				protocolId,
				typeId: protocol.typeId,
			});
			const now = nowInstant();
			// The list per front matter: the edit passes each block with its front matter, which names the list.
			const lists = new Map<string, string>();
			for (const node of tree.children) {
				if (
					node.type !== "block" ||
					node.pluginId !== PLUGIN_ID ||
					node.access !== "public"
				) {
					continue;
				}
				const frontMatter = node.frontMatter as { data: unknown };
				const parsed = v.safeParse(blockData, frontMatter.data);
				if (!parsed.success) continue;
				const ids = sharedIdsOf(parsed.output, typeShared);
				if ((await sharedRowsOf(db, ids)) === undefined) {
					if (refusal === "skip") continue;
					if (refusal === "veto") {
						throw new HookAbort(m.error_calendar_not_shared);
					}
					throw new ActionAbort(m.error_calendar_not_shared);
				}
				const window = windowOf(parsed.output, protocol, now, zone);
				// Everybody reads the captured list, so its times are those of the protocol.
				const env = { ...listingEnv(), zoneOf: async () => zone };
				const events = await listEventsFor(db, env, {
					calendarIds: ids,
					from: window.from,
					to: window.to,
				});
				lists.set(
					JSON.stringify(frontMatter.data),
					captureBody(
						events.map((item) => ({
							title: item.title,
							start: item.start,
							allDay: item.allDay,
							calendarName: item.calendar.name,
						})),
						parsed.output.max,
					),
				);
			}
			if (lists.size === 0) return;
			const stamp = nowInstant().toString();
			await ctx.protocols.editBlocks({
				protocolId,
				lang: BLOCK_LANG,
				change: (block) => {
					const body = lists.get(JSON.stringify(block.data));
					if (body === undefined || body === block.body) return undefined;
					return { body, data: { ...block.data, captured: stamp } };
				},
			});
		};

		// Jobs.
		ctx.jobs.define<{ calendarId: string }>("pull", async ({ calendarId }) => {
			await runPull(ctx.db, pullEnvWith(), calendarId);
		});
		ctx.jobs.define<{ sourceKey: string; calendarId: string; version: number }>(
			"push",
			async (job) => {
				await runPush(ctx.db, pushEnv(), job);
				await dropEnded(ctx.db, job.sourceKey);
			},
		);
		// One batch of an event's reconciliation (a page of an `everyone` audience); see `reconcileBatch`.
		ctx.jobs.define<ReconcileBatch>("reconcile", async (batch) => {
			await reconcileBatch(ctx.db, sourceEnvWith(), batch);
		});

		type ResyncJob = {
			after?: string;
			kindKey?: string;
			everyone?: boolean;
			groups?: string[];
			/** The events of this meeting type that go to its shared calendar and start today or later. */
			typeId?: string;
		};
		/**
		 * Reconciles the stored events one page at a time: all of them, or those of one kind, or those whose
		 * audience names a group or everyone, or the upcoming ones of a meeting type. A resync changes no event, so it needs no outbox point: it queues
		 * the first batch of each event as a job. While that job waits, another resync of the event adds none,
		 * because the batch reads the event, its audience and the users' choices when it runs.
		 */
		ctx.jobs.define<ResyncJob>("resync", async (job) => {
			const pageSize = 100;
			const filtered =
				job.kindKey !== undefined ||
				job.everyone === true ||
				job.groups !== undefined ||
				job.typeId !== undefined;
			const today = nowInstant()
				.toZonedDateTimeISO(await ctx.time.getTimezone())
				.toPlainDate()
				.toString();
			const rows = await ctx.db
				.select({
					sourceKey: sourceEvent.sourceKey,
					audience: sourceEvent.audience,
					pluginId: sourceEvent.pluginId,
					kind: sourceEvent.kind,
					payload: sourceEvent.payload,
					context: sourceEvent.context,
				})
				.from(sourceEvent)
				.where(
					job.after === undefined
						? undefined
						: gt(sourceEvent.sourceKey, job.after),
				)
				.orderBy(sourceEvent.sourceKey)
				.limit(pageSize);
			for (const row of rows) {
				const audience = row.audience as CalendarAudience;
				const matches =
					!filtered ||
					(job.kindKey !== undefined &&
						`${row.pluginId}/${row.kind}` === job.kindKey) ||
					(job.everyone === true && audience.everyone === true) ||
					(job.groups !== undefined &&
						(audience.groups ?? []).some((group) =>
							job.groups!.includes(group),
						)) ||
					(job.typeId !== undefined &&
						audience.sharedCalendar === true &&
						reaches(row.payload as StoredPayload, today) &&
						(await typeIdOf(row.context)) === job.typeId);
				if (matches) {
					await ctx.jobs.enqueue(
						"reconcile",
						{ sourceKey: row.sourceKey, change: newId() },
						{ key: `reconcile:${row.sourceKey}:resync` },
					);
				}
			}
			if (rows.length === pageSize) {
				const last = rows[rows.length - 1]!.sourceKey;
				await ctx.jobs.enqueue(
					"resync",
					{ ...job, after: last },
					{ key: `resync:${last}:${JSON.stringify(job)}` },
				);
			}
		});

		// Core events: a user's groups, accounts and sign-in change who receives what. They arrive after the
		// change is committed, so a resync that is still waiting covers it, and its key adds no second one.
		ctx.hooks.after("group.changed", async ({ added, removed }) => {
			const changed = [...added, ...removed];
			if (changed.length === 0) return;
			await ctx.jobs.enqueue(
				"resync",
				{ groups: changed },
				{ key: `resync-groups:${changed.sort().join(",")}` },
			);
		});
		ctx.hooks.after("user.created", async () => {
			await ctx.jobs.enqueue(
				"resync",
				{ everyone: true },
				{ key: "resync-everyone" },
			);
		});
		// A type's events move to its new shared calendar: a resync writes them there and removes them from the old one.
		ctx.hooks.after("settings.changed", async (change) => {
			if (change.pluginId !== ctx.id || change.scope !== "meetingType") return;
			await ctx.jobs.enqueue(
				"resync",
				{ typeId: change.scopeId! },
				{ key: `resync-type:${change.scopeId!}` },
			);
		});
		// The events that could not be written while a service was off are written once its plugin is back.
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			const rows = await ctx.db
				.selectDistinct({ provider: account.provider })
				.from(account);
			if (!rows.some((row) => row.provider.startsWith(`${pluginId}/`))) return;
			await ctx.jobs.enqueue(
				"resync",
				{},
				{ key: `resync-service:${pluginId}` },
			);
		});
		ctx.hooks.after("user.deleted", async ({ userId }) => {
			// The events in the calendars of the user end with the account; those in shared calendars stay.
			const own = await ctx.db
				.select({ sourceKey: sourceEvent.sourceKey })
				.from(sourceEvent)
				.innerJoin(calendar, eq(calendar.id, sourceEvent.calendarId))
				.where(eq(calendar.ownerId, userId));
			for (const { sourceKey } of own) {
				await removeSource(ctx.db, sourceEnvWith(), sourceKey);
			}
			await ctx.db.transaction(async (tx) => {
				await tx
					.update(sourceEvent)
					.set({ createdBy: null })
					.where(eq(sourceEvent.createdBy, userId));
				await tx.delete(signIn).where(eq(signIn.userId, userId));
				await tx
					.delete(account)
					.where(and(eq(account.scope, "user"), eq(account.ownerId, userId)));
				await tx.delete(kindSetting).where(eq(kindSetting.userId, userId));
			});
			await dropEnded(ctx.db);
		});

		// -- Actions --------------------------------------------------------------------------------

		/** The user an action acts for; a request without a signed-in user is refused. */
		const userOf = (actor: Actor): string => {
			if (actor.kind !== "user" || actor.id === undefined) {
				throw new ActionAbort(m.error_sign_in_required);
			}
			return actor.id;
		};

		const isAdmin = () =>
			ctx.permissions.allows({ permission: PERMISSION_MANAGE });

		ctx.actions.define("calendars", {
			...declared.calendars,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => calendarsFor(db, userOf(actor)),
		});

		ctx.actions.define("accounts", {
			...declared.accounts,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) =>
				listAccounts(db, providerEnv, {
					scope: "user",
					ownerId: userOf(actor),
				}),
		});

		ctx.actions.define("services", {
			...declared.services,
			permission: PERMISSION_READ,
			handler: async () =>
				[{ key: CALDAV, provider: caldav }, ...providers.list()].map(
					({ key, provider }) => ({
						key,
						label: provider.label(),
						signIn: provider.signIn !== undefined,
						fields: (provider.fields ?? []).map(
							({ id, label, hint, type = "text", required = true }) => ({
								id,
								label: label(),
								...(hint === undefined ? {} : { hint: hint() }),
								type,
								required,
							}),
						),
					}),
				),
		});

		type TypedAccount = v.InferOutput<typeof accountInput>;
		/** Asks the service of an account for its calendars, with what the form says, without storing anything. */
		const testAccount = async (
			db: PluginDb,
			owner: AccountOwner,
			{ id: accountId, ...input }: Omit<TypedAccount, "label">,
		) => {
			const { provider, opened } = await typedAccount(
				db,
				providerEnv,
				owner,
				accountId,
				input,
			);
			const found = await calendarsAt(providerEnv, provider, opened);
			return {
				calendars: found.map((item) => ({
					href: item.id,
					displayName: item.name,
				})),
			};
		};
		const signInAt = async (
			db: PluginDb,
			userId: string,
			owner: AccountOwner,
			input: TypedAccount,
		) => ({
			url: await startSignIn(db, accountEnv, {
				...input,
				userId,
				owner,
				baseUrl: ctx.config.baseUrl,
			}),
		});

		ctx.actions.define("testAccount", {
			...declared.testAccount,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) =>
				testAccount(db, { scope: "user", ownerId: userOf(actor) }, input),
		});

		ctx.actions.define("saveAccount", {
			...declared.saveAccount,
			permission: PERMISSION_READ,
			handler: async ({ id: accountId, ...input }, { actor, db }) =>
				saveAccount(
					db,
					accountEnv,
					{ scope: "user", ownerId: userOf(actor) },
					accountId,
					input,
				),
		});

		ctx.actions.define("signIn", {
			...declared.signIn,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				return signInAt(db, userId, { scope: "user", ownerId: userId }, input);
			},
		});

		ctx.actions.define("signInShared", {
			...declared.signInShared,
			permission: PERMISSION_MANAGE,
			handler: async (input, { actor, db }) =>
				signInAt(db, userOf(actor), { scope: "shared" }, input),
		});

		// Where the page of a service sends people back to. The random `state` in the address says what they came for.
		ctx.routes.add({
			method: "GET",
			path: "/sign-in",
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db, query }) => {
				const { scope, result } = await finishSignIn(
					db,
					{
						...accountEnv,
						mayManage: isAdmin,
						failed: (error, provider) =>
							ctx.logger.warn(
								{ error, provider },
								"A calendar account could not be connected",
							),
					},
					{
						userId: userOf(actor),
						baseUrl: ctx.config.baseUrl,
						query: Object.fromEntries(query),
					},
				);
				const page = scope === "user" ? "/settings" : "/admin/plugins";
				return new Response(null, {
					status: 303,
					headers: {
						location: `${ctx.config.baseUrl}${page}?calendar-account=${result}`,
						"cache-control": "no-store",
						"referrer-policy": "no-referrer",
					},
				});
			},
		});

		ctx.actions.define("deleteAccount", {
			...declared.deleteAccount,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				await deleteAccount(
					db,
					{ scope: "user", ownerId: userOf(actor) },
					input.id,
				);
				return {};
			},
		});

		ctx.actions.define("setCalendar", {
			...declared.setCalendar,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				const [row] = await db
					.select({ ownerId: calendar.ownerId })
					.from(calendar)
					.where(eq(calendar.id, input.calendarId));
				const shared = row !== undefined && row.ownerId === null;
				if (shared && !(await isAdmin())) {
					throw new ActionAbort(m.error_calendar_not_found);
				}
				const { calendarId, ...flags } = input;
				const saved = await setCalendarFlags(
					db,
					{ now: () => nowInstant().toString() },
					calendarId,
					{ ownerId: userId, shared },
					flags,
				);
				// A calendar that starts being pulled is read at once, not at its first interval.
				if (saved.pull) await refreshNow(calendarId);
				return saved;
			},
		});

		ctx.actions.define("events", {
			...declared.events,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				const now = nowInstant();
				const calendarIds = (await calendarsFor(db, userId))
					.filter((item) => item.pull)
					.map((item) => item.id);
				const items = await listEventsFor(db, listingEnv(), {
					userId,
					calendarIds,
					from: now,
					to: now.add({ hours: 24 * input.days }),
				});
				return items;
			},
		});

		ctx.actions.define("sharedAccounts", {
			...declared.sharedAccounts,
			permission: PERMISSION_MANAGE,
			handler: async (_input, { db }) =>
				listAccounts(db, providerEnv, { scope: "shared" }),
		});

		// The shared calendars' names and push flags only, for a meeting type's receiver list. The account's
		// server, user name and password stay with `sharedAccounts`, which is for managers.
		ctx.actions.define("sharedCalendarNames", {
			...declared.sharedCalendarNames,
			permission: PERMISSION_SHARED_NAMES,
			handler: async (_input, { db }) =>
				(await listAccounts(db, providerEnv, { scope: "shared" })).flatMap(
					(account) =>
						account.calendars.map((calendar) => ({
							id: calendar.id,
							displayName: calendar.displayName,
							push: calendar.push,
						})),
				),
		});

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => ({
				sharedCalendarId: (await sharedCalendarOfType(typeId)) ?? "",
			}),
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, sharedCalendarId }, { db }) => {
				const stored = (await sharedCalendarOfType(typeId)) ?? "";
				// An unchanged choice is kept, also when its calendar stopped receiving events meanwhile.
				if (sharedCalendarId === stored) return {};
				if (sharedCalendarId !== "") {
					const [found] = await db
						.select({ id: calendar.id })
						.from(calendar)
						.where(
							and(
								eq(calendar.id, sharedCalendarId),
								isNull(calendar.ownerId),
								eq(calendar.push, true),
							),
						);
					if (found === undefined) {
						throw new ActionAbort(m.error_calendar_not_found);
					}
				}
				// `null` clears a setting.
				await ctx.settings
					.type(typeId)
					.set({ sharedCalendarId: sharedCalendarId || null } as never);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return {};
			},
		});

		ctx.actions.define("testSharedAccount", {
			...declared.testSharedAccount,
			permission: PERMISSION_MANAGE,
			handler: async (input, { db }) =>
				testAccount(db, { scope: "shared" }, input),
		});

		ctx.actions.define("saveSharedAccount", {
			...declared.saveSharedAccount,
			permission: PERMISSION_MANAGE,
			handler: async ({ id: accountId, ...input }, { db }) =>
				saveAccount(db, accountEnv, { scope: "shared" }, accountId, input),
		});

		ctx.actions.define("deleteSharedAccount", {
			...declared.deleteSharedAccount,
			permission: PERMISSION_MANAGE,
			handler: async (input, { db }) => {
				await deleteAccount(db, { scope: "shared" }, input.id);
				return {};
			},
		});

		ctx.actions.define("settings", {
			...declared.settings,
			permission: PERMISSION_MANAGE,
			handler: async () => {
				const current = await readGlobal();
				return { removeMode: current.removeMode };
			},
		});

		ctx.actions.define("saveSettings", {
			...declared.saveSettings,
			permission: PERMISSION_MANAGE,
			handler: async (input) => {
				await settings.set({ removeMode: input.removeMode });
				return {};
			},
		});

		ctx.actions.define("sourceKinds", {
			...declared.sourceKinds,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) =>
				(await kindChoicesOf(db, registry, userOf(actor))).map((choice) => ({
					key: choice.key,
					pluginId: choice.pluginId,
					label: choice.label(),
					defaultEnabled: choice.defaultEnabled,
					enabled: choice.enabled,
					...(choice.calendarId === undefined
						? {}
						: { calendarId: choice.calendarId }),
				})),
		});

		ctx.actions.define("saveSourceKind", {
			...declared.saveSourceKind,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				if (!kindKnown(input.key))
					throw new ActionAbort(m.error_source_kind_unknown);
				if (
					input.calendarId !== undefined &&
					!(await calendarsFor(db, userId, { writable: true })).some(
						(item) => item.id === input.calendarId,
					)
				) {
					throw new ActionAbort(m.error_calendar_not_found);
				}
				await db.transaction(async (tx) => {
					await saveKindChoice(
						tx,
						userId,
						input.key,
						{
							enabled: input.enabled,
							...(input.calendarId === undefined
								? {}
								: { calendarId: input.calendarId }),
						},
						nowInstant().toString(),
					);
				});
				await ctx.jobs.enqueue(
					"resync",
					{ kindKey: input.key },
					{ key: `resync-kind:${input.key}:${nowInstant().toString()}` },
				);
				return {};
			},
		});

		type TypedEvent = Omit<v.InferOutput<typeof eventInput>, "calendarId">;

		/** Who somebody invites in the form: people, the members of groups now, and addresses. */
		const typedInvitees = async ({
			people: personIds = [],
			groups = [],
			addresses = [],
		}: TypedEvent): Promise<CalendarInvitee[]> => {
			const members = await Promise.all(
				groups.map(async (group) => {
					const found = await directory()?.membersOf(group);
					// The people directory is off: nobody would be invited, without a word.
					if (found === undefined)
						throw new ActionAbort(m.error_attendee_unknown);
					return found;
				}),
			);
			return [
				...personIds.map((personId) => ({ personId })),
				...members.flat(),
				...addresses.map(({ address, name }) => {
					if (!isAddress(address.trim())) {
						throw new ActionAbort(m.error_attendee_address);
					}
					return { address, ...(name === undefined ? {} : { name }) };
				}),
			];
		};

		/** The times somebody typed: dates for all day, or dates with a time, and the rule of a repeat. */
		const typedTimes = ({ allDay, start, end, rule }: TypedEvent) => {
			const timeOf = (text: string) =>
				allDay
					? Temporal.PlainDate.from(text.slice(0, 10))
					: Temporal.PlainDateTime.from(text);
			const times = {
				start: timeOf(start),
				end: end === undefined ? undefined : timeOf(end),
				recurrence: rule === undefined ? undefined : { rule },
			};
			if (rule !== undefined) {
				try {
					payloadOf({ title: "", start: times.start, recurrence: { rule } });
				} catch {
					throw new ActionAbort(m.error_repeat);
				}
			}
			return times;
		};

		/** The event somebody typed into the form. */
		const typedEvent = async (
			input: v.InferOutput<typeof eventInput>,
		): Promise<NewCalendarEvent> => {
			const { calendarId, title, location, description } = input;
			const { start, end, recurrence } = typedTimes(input);
			const attendees = await typedInvitees(input);
			return {
				calendarId,
				title,
				start,
				...(end === undefined ? {} : { end }),
				...(location === undefined ? {} : { location }),
				...(description === undefined ? {} : { description }),
				...(recurrence === undefined ? {} : { recurrence }),
				...(attendees.length === 0 ? {} : { attendees }),
			};
		};

		ctx.actions.define("createEvent", {
			...declared.createEvent,
			permission: PERMISSION_CREATE,
			handler: async (input, { actor, db }) =>
				createEventIn(
					db,
					{ userId: userOf(actor), sender: PLUGIN_ID },
					await typedEvent(input),
				),
		});

		ctx.actions.define("createSharedEvent", {
			...declared.createSharedEvent,
			permission: PERMISSION_CREATE,
			handler: async (input, { actor, db }) =>
				createEventIn(
					db,
					{ userId: userOf(actor), sender: PLUGIN_ID, scope: "shared" },
					await typedEvent(input),
				),
		});

		// -- Invitations ----------------------------------------------------------------------------

		const viewEnv = async (userId: string): Promise<ViewEnv> => ({
			now: nowInstant,
			people,
			zoneOf: zoneOfContext,
			readerZone: await ctx.time.getTimezone({ userId }),
		});

		ctx.actions.define("invitations", {
			...declared.invitations,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => {
				const userId = userOf(actor);
				const env = await viewEnv(userId);
				return {
					invited: await listInvitations(db, env, userId),
					created: await listOwn(db, env, userId),
				};
			},
		});

		ctx.actions.define("ownEvent", {
			...declared.ownEvent,
			permission: PERMISSION_CREATE,
			handler: async ({ sourceKey, ...selection }, { actor, db }) => {
				const userId = userOf(actor);
				const own = await ownEventOf(db, sourceKey, userId);
				const payload = own.payload as StoredPayload;
				const { recurrence, ...details } = selected(payload, selection);
				const { title, start, end, allDay, location, description } = details;
				const zone = await zoneOfContext(own.context);
				const readerZone = await ctx.time.getTimezone({ userId });
				return {
					revision: own.revision,
					title,
					start,
					...(end === undefined ? {} : { end }),
					allDay,
					...(location === undefined ? {} : { location }),
					...(description === undefined ? {} : { description }),
					...(recurrence === undefined ? {} : { rule: recurrence.rule }),
					...(zone === readerZone || allDay ? {} : { timeZone: zone }),
					attendees: await invitedByCreator(db, people, sourceKey),
					dates: upcomingDates(payload, zone, nowInstant(), DATES_OFFERED)
						.filter(({ at }) => at !== undefined)
						.map(({ at, event }) => ({ at: at!, start: event.start })),
				};
			},
		});

		ctx.actions.define("changeEvent", {
			...declared.changeEvent,
			permission: PERMISSION_CREATE,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				const { sourceKey, scope, at, revision, title } = input;
				const own = await ownEventOf(db, sourceKey, userId);
				if (own.revision !== revision) {
					throw new ActionAbort(m.error_event_changed);
				}
				const { recurrence, ...times } = typedTimes(input);
				const change: CalendarEventPatch = {
					title,
					...times,
					location: input.location,
					description: input.description,
				};
				if (scope !== "this") {
					const staying = new Set(input.attendees);
					change.recurrence = recurrence;
					change.attendees = [
						...(await attendeesOf(db, sourceKey))
							.filter(({ id }) => staying.has(id))
							.map(inviteeOf),
						...(await typedInvitees(input)),
					];
				}
				return changeEventOf(
					db,
					{ userId, sender: PLUGIN_ID },
					own,
					{ scope, at },
					change,
				);
			},
		});

		ctx.actions.define("cancelEvent", {
			...declared.cancelEvent,
			permission: PERMISSION_CREATE,
			handler: async ({ sourceKey, ...selection }, { actor, db }) => {
				const userId = userOf(actor);
				await cancelEventOf(
					db,
					{ userId, sender: PLUGIN_ID },
					await ownEventOf(db, sourceKey, userId),
					selection,
				);
				return {};
			},
		});

		ctx.actions.define("reply", {
			...declared.reply,
			permission: PERMISSION_READ,
			handler: async (input, { actor, db }) => {
				const userId = userOf(actor);
				const row = await invitationFor(
					db,
					await viewEnv(userId),
					userId,
					input.id,
				);
				if (row === undefined) throw new ActionAbort(m.error_invitation_over);
				await answer(db, row, input.reply);
				return {};
			},
		});

		ctx.actions.define("invitation", {
			...declared.invitation,
			permission: PERMISSION_REPLY,
			handler: async (input, { db }) => {
				const found =
					input.token === undefined
						? undefined
						: await attendeeOfToken(db, input.token);
				if (found === undefined) {
					return { state: "gone", differing: [], attendees: [] };
				}
				const { row, source } = found;
				const ahead = await isAhead(
					{ now: nowInstant, zoneOf: zoneOfContext },
					source,
				);
				const { title, location, url, description } =
					source.payload as StoredPayload;
				const attendees = await namedAttendees(db, people, row.sourceKey);
				const { next, ...series } = whenParts(
					source.payload as StoredPayload,
					await zoneOfContext(source.context),
					nowInstant(),
				);
				return {
					state: ahead ? "open" : "over",
					title,
					...(next === undefined ? {} : { when: next }),
					...series,
					...(location === undefined ? {} : { location }),
					// Another plugin gave the address; only one of the web becomes a link.
					...(url !== undefined && /^https?:\/\//.test(url) ? { url } : {}),
					...(description === undefined ? {} : { description }),
					name: attendees.find(({ id }) => id === row.id)!.name,
					...(row.reply === null ? {} : { reply: row.reply }),
					attendees,
				};
			},
		});

		// The form of the page above. A link that is opened changes nothing, because mail programs open links to check
		// them; the answer counts when the form is sent.
		ctx.routes.add({
			method: "POST",
			path: "/reply",
			auth: "public",
			body: "form",
			maxBytes: 10_000,
			handler: async (form, { db }) => {
				const parsed = v.safeParse(v.object({ token, reply }), {
					token: form.get("token"),
					reply: form.get("reply"),
				});
				if (!parsed.success) return new Response(null, { status: 400 });
				const found = await attendeeOfToken(db, parsed.output.token);
				const env = { now: nowInstant, zoneOf: zoneOfContext };
				const answered =
					found !== undefined && (await isAhead(env, found.source));
				if (answered) await answer(db, found.row, parsed.output.reply);
				const query = new URLSearchParams({
					token: parsed.output.token,
					...(answered ? { done: "1" } : {}),
				});
				return new Response(null, {
					status: 303,
					headers: {
						location: `/p/x/builtin/calendar/reply?${query.toString()}`,
						"cache-control": "no-store",
						"referrer-policy": "no-referrer",
					},
				});
			},
		});

		/** The events of a block now, and the calendars it names, for a reader of the internal parts. */
		const liveEventsOf = async (
			db: PluginDb,
			protocol: ProtocolSummary,
			attributes: unknown,
		) => {
			if (!(await ctx.access.canReadInternal(protocol.id))) {
				throw new ActionAbort(m.error_forbidden);
			}
			const parsed = v.safeParse(blockData, attributes);
			if (!parsed.success) throw new ActionAbort(m.error_block_invalid);
			const typeShared = await sharedCalendarOf({ typeId: protocol.typeId });
			const ids = sharedIdsOf(parsed.output, typeShared);
			const rows = await sharedRowsOf(db, ids);
			if (rows === undefined)
				throw new ActionAbort(m.error_calendar_not_shared);
			const zone = await ctx.time.getTimezone({
				protocolId: protocol.id,
				typeId: protocol.typeId,
			});
			const window = windowOf(parsed.output, protocol, nowInstant(), zone);
			const events = await listEventsFor(db, listingEnv(), {
				calendarIds: ids,
				from: window.from,
				to: window.to,
			});
			return { rows, events: events.slice(0, parsed.output.max) };
		};

		ctx.actions.define("blockEvents", {
			...declared.blockEvents,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				const protocol = await ctx.protocols.get(input.protocolId);
				if (protocol === undefined)
					throw new ActionAbort(m.error_protocol_not_found);
				// A saved or published protocol shows its captured list (its body), never the live calendars.
				if (protocol.status !== "draft") {
					return { mode: "captured" as const, events: [], addable: [] };
				}
				const { rows, events } = await liveEventsOf(
					db,
					protocol,
					input.attributes,
				);
				const canCreate = await ctx.permissions.allows({
					permission: PERMISSION_CREATE,
				});
				return {
					mode: "live" as const,
					events,
					addable: canCreate
						? rows
								.filter((item) => item.row.push)
								.map((item) => ({
									id: item.row.id,
									name: item.row.displayName,
								}))
						: [],
				};
			},
		});

		// Where a protocol is read, a draft shows its events of now to those who may see them, and everybody else
		// the list captured into the text, which the view reads itself.
		const loadView = async ({
			protocolId,
			blocks,
		}: ViewRequest): Promise<EventsViewData[]> => {
			const protocol = await ctx.protocols.get(protocolId);
			const mayRead = await ctx.permissions.allows({
				permission: PERMISSION_READ,
			});
			if (protocol?.status !== "draft" || !mayRead) {
				return blocks.map(() => ({}));
			}
			return Promise.all(
				blocks.map(async ({ attributes }) => {
					try {
						const { events } = await liveEventsOf(ctx.db, protocol, attributes);
						return {
							events: events.map(
								({ id, title, start, end, allDay, calendar, flagged }) => ({
									id,
									title,
									start,
									...(end === undefined ? {} : { end }),
									allDay,
									calendar: { name: calendar.name, scope: calendar.scope },
									flagged,
								}),
							),
						};
					} catch (error) {
						// A block that names no calendar it may show has nothing but its captured list.
						if (error instanceof ActionAbort) return {};
						throw error;
					}
				}),
			);
		};
		for (const lang of ["calendar", "upcoming"]) {
			ctx.views.define(lang, { load: loadView });
		}

		ctx.actions.define("captureNow", {
			...declared.captureNow,
			permission: PERMISSION_READ,
			handler: async (input, { db }) => {
				await captureBlocks(input.protocolId, "fail", db);
				return {};
			},
		});

		// The capture of the calendar blocks. A publish captures first, while the protocol is still a draft, and a
		// refused calendar vetoes the publish. Each save of a draft by a person captures again, as a system edit.
		ctx.hooks.before("protocol.before-publish", async ({ protocolId }) => {
			await captureBlocks(protocolId, "veto");
		});
		ctx.hooks.after("document.draft-saved", async ({ protocolId }) => {
			await captureBlocks(protocolId, "skip");
		});

		// -- Feed -----------------------------------------------------------------------------------

		/** The environment of the feed: the removal mode, time zones, group members and kind defaults. */
		const feedEnv = (): FeedEnv => ({
			baseUrl: ctx.config.baseUrl,
			removeMode: async () => (await readGlobal()).removeMode,
			zoneOf: zoneOfContext,
			withGroups: (groups) => ctx.users.withGroups(groups),
			kindDefault: (key) => registry.get(key)?.defaultEnabled === true,
			people,
		});

		ctx.actions.define("feedStatus", {
			...declared.feedStatus,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => feedStatusOf(db, userOf(actor)),
		});

		ctx.actions.define("rotateFeed", {
			...declared.rotateFeed,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => {
				const userId = userOf(actor);
				const token = await rotateFeedToken(
					db,
					userId,
					nowInstant().toString(),
				);
				await ctx.audit.write(db, {
					action: "feed.rotated",
					subject: userId,
				});
				return feedUrlsOf(ctx.config.baseUrl, token);
			},
		});

		ctx.actions.define("turnOffFeed", {
			...declared.turnOffFeed,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => {
				const userId = userOf(actor);
				await turnOffFeedToken(db, userId);
				await ctx.audit.write(db, {
					action: "feed.turned-off",
					subject: userId,
				});
				return {};
			},
		});

		/**
		 * Answers a feed: the user's whole feed, or one source's entry. An unknown token, or a source the user does
		 * not receive, is 404; a request with the current entity tag is 304.
		 */
		const feedAnswer = async (
			db: PluginDb,
			file: string,
			headers: Headers,
			sourceKey?: string,
		): Promise<Response> => {
			const token = tokenOfFile(file);
			const userId =
				token === undefined ? undefined : await userOfToken(db, token);
			if (userId === undefined) return new Response(null, { status: 404 });
			const { body, etag, empty } = await feedBody(
				db,
				feedEnv(),
				userId,
				sourceKey,
			);
			if (sourceKey !== undefined && empty) {
				return new Response(null, { status: 404 });
			}
			const cacheHeaders = { etag, "cache-control": "private, no-cache" };
			if (matchesEtag(headers.get("if-none-match"), etag)) {
				return new Response(null, { status: 304, headers: cacheHeaders });
			}
			return new Response(body, {
				status: 200,
				headers: {
					...cacheHeaders,
					"content-type": "text/calendar; charset=utf-8",
				},
			});
		};

		// The feed routes carry their token in the path, so they need no session or permission: the token is the
		// credential, and an unknown one is answered exactly like a missing feed.
		ctx.routes.add({
			method: "GET",
			path: "/feed/:file",
			auth: "public",
			handler: async (_input, { db, params, headers }) =>
				feedAnswer(db, params["file"] as string, headers),
		});
		ctx.routes.add({
			method: "GET",
			path: "/feed/:file/source/:plugin/:entity",
			auth: "public",
			handler: async (_input, { db, params, headers }) => {
				const sourceKey = sourceKeyOfPath(
					params["plugin"] as string,
					params["entity"] as string,
				);
				if (sourceKey === undefined) return new Response(null, { status: 404 });
				return feedAnswer(db, params["file"] as string, headers, sourceKey);
			},
		});

		ctx.actions.define("resyncAll", {
			...declared.resyncAll,
			permission: PERMISSION_MANAGE,
			handler: async () => {
				await ctx.jobs.enqueue(
					"resync",
					{},
					{ key: `resync-all:${nowInstant().toString()}` },
				);
				return {};
			},
		});

		// -- Exports ----------------------------------------------------------------------------------

		// Whose calendars somebody may use: their own. The system asks for anybody.
		const forUser = (userId: string) => {
			const { kind, id } = ctx.actor();
			if (kind !== "system" && id !== userId) throw new AccessDenied();
		};

		/** Who changes an event through an export: a user who may create events, or nobody for the system. */
		const changing = async (): Promise<string | undefined> => {
			const { kind, id: userId } = ctx.actor();
			if (kind === "system") return undefined;
			if (
				userId === undefined ||
				!(await ctx.permissions.allows({ permission: PERMISSION_CREATE }))
			) {
				throw new AccessDenied();
			}
			return userId;
		};
		/** An event for whoever asks: its creator, or the system. */
		const readable = async (sourceKey: string) => {
			const { kind, id: userId } = ctx.actor();
			if (kind !== "system" && userId === undefined) return undefined;
			return ownEvent(
				ctx.db,
				sourceKey,
				kind === "system" ? undefined : userId,
			);
		};
		const selectionOf = ({
			scope = "all",
			at,
		}: CalendarEventSelection): Selection => ({
			scope,
			at: at === undefined ? undefined : wallClockText(at),
		});

		// The exports depend on the caller: a plugin writes events and registers kinds under its own id only.
		return exportsFor((caller): CalendarExports => ({
			upsertEvent: async (
				input: CalendarEventInput,
				context?: TimezoneContext,
			) => {
				requireSystem(ctx, "upsertEvent");
				return upsertSource(
					ctx.db,
					sourceEnvWith(),
					input,
					context,
					caller,
					kindKnown,
				);
			},
			createEvent: async (input, context) => {
				const userId = await changing();
				return createEventIn(
					ctx.db,
					{ userId, sender: caller, context },
					input,
				);
			},
			getEvent: async (sourceKey) => {
				const own = await readable(sourceKey);
				if (own === undefined) return undefined;
				return {
					sourceKey,
					...(own.calendarId === null ? {} : { calendarId: own.calendarId }),
					...(own.createdBy === null ? {} : { createdBy: own.createdBy }),
					event: detailsOf(own.payload as StoredPayload),
					attendees: await namedAttendees(ctx.db, people, sourceKey),
					timeZone: await zoneOfContext(own.context),
				};
			},
			listDates: async (sourceKey, { limit = 20 } = {}) => {
				const own = await readable(sourceKey);
				if (own === undefined) return [];
				return upcomingDates(
					own.payload as StoredPayload,
					await zoneOfContext(own.context),
					nowInstant(),
					Math.min(Math.max(limit, 1), MAX_DATES_LISTED),
				).map(({ at, event }) => ({
					...(at === undefined ? {} : { at: wallClockOf(at) }),
					event: dateDetailsOf(event),
				}));
			},
			changeEvent: async (selection, change) => {
				const userId = await changing();
				return changeEventOf(
					ctx.db,
					{ userId, sender: caller },
					await ownEventOf(ctx.db, selection.sourceKey, userId),
					selectionOf(selection),
					change,
				);
			},
			cancelEvent: async (selection) => {
				const userId = await changing();
				await cancelEventOf(
					ctx.db,
					{ userId, sender: caller },
					await ownEventOf(ctx.db, selection.sourceKey, userId),
					selectionOf(selection),
				);
			},
			removeEvent: async (sourceKey, options) => {
				requireSystem(ctx, "removeEvent");
				parseSourceKey(sourceKey, caller);
				await removeSource(ctx.db, sourceEnvWith(), sourceKey, options);
			},
			attendeesOf: async (sourceKey) => {
				requireSystem(ctx, "attendeesOf");
				parseSourceKey(sourceKey, caller);
				return namedAttendees(ctx.db, people, sourceKey);
			},
			registerSourceKind: (kind) => {
				registry.register(caller, kind);
			},
			registerProvider: (provider) => providers.register(caller, provider),
			flaggedSourceKeys: async (sourceKeys) => {
				requireSystem(ctx, "flaggedSourceKeys");
				if (sourceKeys.length === 0) return [];
				const rows = await ctx.db
					.select({ sourceKey: link.sourceKey })
					.from(link)
					.where(
						and(
							inArray(link.sourceKey, sourceKeys),
							eq(link.state, "externally_modified"),
						),
					);
				return [...new Set(rows.map((row) => row.sourceKey))];
			},
			buildICS: (entries) => buildICS(entries),
			listEvents: async (query) => {
				if (!(await ctx.permissions.allows({ permission: PERMISSION_READ }))) {
					throw new AccessDenied();
				}
				if (query.userId !== undefined) forUser(query.userId);
				return listEventsFor(ctx.db, listingEnv(), query);
			},
			syncNow: async (userId) => {
				forUser(userId);
				for (const item of await calendarsFor(ctx.db, userId)) {
					if (item.pull) await refreshNow(item.id);
				}
			},
			listCalendars: async (userId, options) => {
				forUser(userId);
				return calendarsFor(ctx.db, userId, options);
			},
			getDefaultCalendar: async (userId) => {
				forUser(userId);
				const [found] = await ctx.db
					.select({ row: calendar, scope: account.scope })
					.from(calendar)
					.innerJoin(account, eq(account.id, calendar.accountId))
					.where(
						and(eq(calendar.ownerId, userId), eq(calendar.isDefault, true)),
					);
				if (found === undefined) return undefined;
				const { row } = found;
				return {
					id: row.id,
					accountId: row.accountId,
					displayName: row.displayName,
					scope: found.scope as "user" | "shared",
					pull: row.pull,
					push: row.push,
					isDefault: row.isDefault,
				};
			},
		}));
	},
});
