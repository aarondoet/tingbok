import { defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { sql } from "drizzle-orm";
import * as v from "valibot";
import { BLOCK_LANG } from "./block.ts";
import { meetingsIn } from "./model.ts";
import { globalSettings, typeSettings } from "./manifest.ts";
import {
	type MeetingCalendar,
	type MeetingPorts,
	type MeetingTypeSettings,
	ensureRecurrences,
	nextMeetingsOf,
	planPublished,
	pushProtocolEvent,
	reconcileCompiled,
	removeProtocolEvent,
} from "./service.ts";
import { MEETING_SEQUENCE } from "./schema.ts";
import { m } from "./i18n.gen.js";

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
					protocolId: v.optional(v.string()),
					slug: v.optional(v.string()),
				}),
			),
		}),
	},
};

export default defineServer({
	actions: declared,
	setup: async (ctx) => {
		// The calendar is optional: without it meetings are planned and no event is written.
		const calendar = (): MeetingCalendar | undefined =>
			ctx.plugins.get("builtin:calendar");

		const ports = (): MeetingPorts => ({
			db: ctx.db,
			protocols: ctx.protocols,
			types: ctx.types,
			...(calendar() === undefined ? {} : { calendar: calendar()! }),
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

		// Every compile and publish reads the meeting blocks of the public text, which holds them all: a meeting block
		// in an internal part is refused by the nesting rules.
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
		await ctx.jobs.enqueue(RECURRENCE_JOB, {}, { key: RECURRENCE_JOB });

		// The calendar's "Meetings" source kind: users choose whether they receive the meetings of the types they read.
		calendar()?.registerSourceKind({
			id: "meetings",
			label: m.source_kind_meetings,
			defaultEnabled: true,
		});

		ctx.actions.define("nextMeetings", {
			...declared.nextMeetings,
			permission: "core:protocol.read",
			protocol: "protocolId",
			handler: async (input, { actor }) => {
				const internal = await ctx.access.canReadInternal(
					actor,
					input.protocolId,
				);
				const meetings = await nextMeetingsOf(ports(), input.protocolId);
				return {
					meetings: meetings.map(({ plannedProtocolId, slug, ...rest }) =>
						internal ? { ...rest, protocolId: plannedProtocolId, slug } : rest,
					),
				};
			},
		});
	},
});
