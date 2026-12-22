import { defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { sql } from "drizzle-orm";
import * as v from "valibot";
import { BLOCK_LANG } from "./block.ts";
import { meetingsIn } from "./model.ts";
import manifest, { globalSettings, typeSettings } from "./manifest.ts";
import {
	type MeetingCalendar,
	type MeetingPorts,
	type MeetingTypeSettings,
	ensureRecurrences,
	meetingUrlOf,
	nextMeetingsOf,
	upcomingMeetingsOf,
	planPublished,
	pushProtocolEvent,
	reconcileCompiled,
	removeProtocolEvent,
} from "./service.ts";
import { MEETING_SEQUENCE } from "./schema.ts";
import { m } from "./i18n.gen.js";
import type { MeetingsExports } from "./types.ts";

/** Signed-in users see the upcoming meetings of the types they may read. */
const PERMISSION_READ = "builtin:meetings.read";

/** The job that creates the planned protocols of the recurrences, once a day. */
const RECURRENCE_JOB = "recurrence";

const declared = {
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

export default defineServer({
	manifest,
	actions: declared,
	setup: async (ctx) => {
		// The calendar is optional: without it meetings are planned and no event is written. It may start after this
		// plugin, and its source kinds are per process, so the kind is registered on every lookup (an idempotent
		// write), not only at setup.
		const calendar = (): MeetingCalendar | undefined => {
			const found = ctx.plugins.get("builtin:calendar");
			found?.registerSourceKind({
				id: "meeting",
				label: m.source_kind_meetings,
				defaultEnabled: true,
			});
			return found;
		};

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
				typeSettings: async (typeId) =>
					v.parse(
						typeSettings,
						await ctx.settings.type(typeId).get(),
					) as MeetingTypeSettings,
				recurrenceDaysAhead: async () =>
					v.parse(globalSettings, await ctx.settings.global.get())
						.recurrenceDaysAhead,
				timeZone: () => ctx.time.getTimezone(),
				now: () => Temporal.Now.instant(),
			};
		};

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

		// Registers the calendar's "Meetings" source kind when the calendar runs at setup; users choose whether they
		// receive the meetings of the types they read.
		calendar();

		// What `builtin:mail` reads for the ICS of an invitation: the online meeting URL of a protocol.
		const exported: MeetingsExports = {
			meetingUrlOf: (protocolId: string) => meetingUrlOf(ports(), protocolId),
		};

		// The types the caller may read decide the meetings: anonymous callers and tokens read no type.
		ctx.actions.define("upcomingMeetings", {
			...declared.upcomingMeetings,
			permission: PERMISSION_READ,
			handler: async (_input, { actor, db }) => {
				const types = await ctx.types.readableBy(actor);
				const meetings = await upcomingMeetingsOf(
					ports(db),
					types.map((type) => type.id),
				);
				const listed = [];
				for (const { plannedProtocolId, slug, url, ...rest } of meetings) {
					const internal = await ctx.access.canReadInternal(
						actor,
						plannedProtocolId,
					);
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
			handler: async (input, { actor, db }) => {
				const internal = await ctx.access.canReadInternal(
					actor,
					input.protocolId,
				);
				const meetings = await nextMeetingsOf(ports(db), input.protocolId);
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
