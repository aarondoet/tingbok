/*
 * The invitation of a rule carries an iCalendar file when the calendar plugin runs: one event at the protocol's
 * date and time, named after the protocol (or its meeting type when it has no title). A lock notice never carries
 * one. The calendar is a fake here, so the test sees the event the mail plugin asks it to write.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { definePlugin } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { delivery } from "./schema.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

const MAIL = "builtin:mail" as PluginId;
const CALENDAR = "builtin:calendar" as PluginId;
const database = await useTestDatabase();

/** What the fake calendar was asked to write: the entries of each `buildICS` call. */
const written: {
	event: { uid: string; title: string; start: string; url?: string };
	zone: string;
}[] = [];

const calendarMessages = sampleMessages("plugin_builtin_calendar_", [
	"title",
	"description",
]);

/** The fake calendar: records the events and returns a recognisable iCalendar text. */
const fakeCalendar: TestPlugin = {
	manifest: definePlugin({
		id: CALENDAR,
		version: "0.5.0",
		apiVersion: "^0.0.0",
		title: calendarMessages.m.title as never,
		description: calendarMessages.m.description as never,
	}),
	server: {
		actions: {},
		setup: () => ({
			buildICS: (
				entries: {
					event: {
						uid: string;
						title: string;
						start: { toString(): string };
						url?: string;
					};
					zone: string;
				}[],
			) => {
				for (const entry of entries) {
					written.push({
						event: {
							uid: entry.event.uid,
							title: entry.event.title,
							start: entry.event.start.toString(),
							...(entry.event.url === undefined
								? {}
								: { url: entry.event.url }),
						},
						zone: entry.zone,
					});
				}
				return `BEGIN:VCALENDAR\r\nFAKE:${entries.length}\r\nEND:VCALENDAR\r\n`;
			},
		}),
	} as never,
};

const MEETINGS = "builtin:meetings" as PluginId;
const meetingsMessages = sampleMessages("plugin_builtin_meetings_", [
	"title",
	"description",
]);

/** The fake meetings plugin: only the protocol `p-1` has an online meeting URL. */
const fakeMeetings: TestPlugin = {
	manifest: definePlugin({
		id: MEETINGS,
		version: "0.7.0",
		apiVersion: "^0.0.0",
		title: meetingsMessages.m.title as never,
		description: meetingsMessages.m.description as never,
	}),
	server: {
		actions: {},
		setup: () => ({
			meetingUrlOf: async (protocolId: string) =>
				protocolId === "p-1" ? "https://meet.example.org/board" : undefined,
		}),
	} as never,
};

let host: TestHost;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const real = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			fakeCalendar,
			fakeMeetings,
			{
				manifest,
				server: real as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		protocols: [
			{
				id: "p-1",
				slug: "2027-01-05-board",
				typeId: "board",
				title: "Board meeting",
				date: "2027-01-05T18:00",
				publicText: "public text",
				internalText: "internal text",
			},
			{
				id: "p-untitled",
				slug: "2027-01-06-untitled",
				typeId: "board",
				date: "2027-01-06",
				publicText: "text",
				internalText: "text",
			},
		],
	});
});

afterAll(async () => {
	await host?.close();
});

const RULE_CONFIG = {
	recipients: [{ target: "invitees@example.org" }],
	templates: {
		en: { subject: "Invitation: {{ protocol.title }}", body: "Agenda" },
	},
};

/** Fires a rule action of the plugin, delivered (at least once) through the outbox. */
async function fireRule(
	ruleRunId: string,
	protocolId: string,
	actionId = "builtin:mail/send-invitation",
): Promise<void> {
	await host.hooks.run(
		"rule.action",
		{
			protocolId,
			typeId: "board",
			ruleRunId,
			ruleId: "invite",
			actionId,
			config: RULE_CONFIG as Record<string, unknown>,
		},
		{ tx: host.db(MAIL) },
	);
	await host.deliverEvents();
}

/** The queued mail of a rule run for the one recipient, read from the plugin's log. */
async function queuedFor(ruleRunId: string, kind: string) {
	const rows = await host.db(MAIL).select().from(delivery);
	return rows.find(
		(row) =>
			row.idempotencyKey === `rule:${ruleRunId}:${kind}:invitees@example.org`,
	);
}

describe("the iCalendar file of a rule invitation", () => {
	it("attaches an event at the protocol's time, named after the protocol", async () => {
		await fireRule("ics-1", "p-1");
		const mail = await queuedFor("ics-1", "invitation");
		expect(mail?.attachments).toEqual([
			expect.objectContaining({
				filename: "invitation.ics",
				contentType: "text/calendar",
			}),
		]);
		expect(written.at(-1)).toEqual({
			event: {
				uid: expect.stringMatching(/^invitation-p-1@/),
				title: "Board meeting",
				start: "2027-01-05T18:00:00",
				url: "https://meet.example.org/board",
			},
			zone: expect.any(String),
		});
	});

	it("names an untitled protocol after its meeting type, and is a date for a day", async () => {
		await fireRule("ics-2", "p-untitled");
		const mail = await queuedFor("ics-2", "invitation");
		expect(mail?.attachments).toHaveLength(1);
		expect(written.at(-1)?.event).toEqual({
			uid: expect.stringMatching(/^invitation-p-untitled@/),
			title: "board",
			start: "2027-01-06",
		});
	});

	it("attaches nothing to a lock notice of the same protocol", async () => {
		await fireRule("ics-3", "p-1", "builtin:mail/send-agenda-lock-notice");
		const mail = await queuedFor("ics-3", "lock-notice");
		expect(mail).toBeDefined();
		expect(mail?.attachments).toBeNull();
	});
});
