/*
 * Sending reminders: the hourly scan of the scheduled ones (one digest per recipient) and the job of a one-off
 * reminder. Recipients are resolved when a mail is sent, so memberships, archiving and opt-outs apply then.
 * Reminders are deliberately not filtered by access.
 */
import type { PluginDb, PluginExports } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, inArray } from "drizzle-orm";
import { assigneesOf, handleResolver, personsOf } from "./assignees.ts";
import type { People } from "./assignees.ts";
import { type TodoStatus, UNRESOLVED } from "./block.ts";
import { type MailedTodo, reminderMail } from "./mails.ts";
import {
	dueReminders,
	type DueReminder,
	effectiveSettings,
	reminderInstant,
	type ReminderOverride,
	type ReminderSettings,
} from "./schedule.ts";
import { todo, todoReminderLog } from "./schema.ts";
import { load, type Stored } from "./service.ts";

export type Mailer = PluginExports["builtin:mail"];

/** What sending reminders needs of the plugin's context. */
export interface NotifyDeps {
	db: PluginDb;
	/** Undefined while the plugin is not running. */
	people(): People | undefined;
	mail(): Mailer | undefined;
	/** The instance settings, defaults filled in. */
	settings(): Promise<ReminderSettings>;
	typeSettings(typeId: string): Promise<ReminderOverride | undefined>;
	/** Whether a user wants reminders. */
	wants(userId: string): Promise<boolean>;
	timeZone(context: { protocolId: string; typeId: string }): Promise<string>;
	protocol(
		protocolId: string,
	): Promise<{ title: string; date: string } | undefined>;
	baseUrl: string;
	now(): Temporal.Instant;
	/** Whether another plugin keeps this reminder of a todo from a person (`reminder.before-send`). */
	withheld(reminder: {
		todoId: string;
		personId: string;
		kind: "digest" | "one-off";
	}): Promise<boolean>;
}

type Recipient = Awaited<
	ReturnType<People["recipientsOf"]>
>["recipients"][number];

/** Who reminders can be sent to: people and mail run, and mail is configured. */
async function senders(
	deps: NotifyDeps,
): Promise<{ people: People; mail: Mailer } | undefined> {
	const people = deps.people();
	const mail = deps.mail();
	if (people === undefined || mail === undefined) return undefined;
	return (await mail.isConfigured()) ? { people, mail } : undefined;
}

/** The recipients of a todo: the persons its handles stand for who have an address and want reminders. */
async function recipientsOf(
	deps: NotifyDeps,
	people: People,
	resolve: ReturnType<typeof handleResolver>,
	handles: readonly string[],
): Promise<Recipient[]> {
	const persons = await personsOf(people, resolve, handles, {
		reminded: true,
	});
	if (persons.length === 0) return [];
	const { recipients } = await people.recipientsOf(
		persons.map((personId) => ({ personId })),
	);
	const wanted: Recipient[] = [];
	for (const recipient of recipients) {
		if (
			recipient.userId === undefined ||
			(await deps.wants(recipient.userId))
		) {
			wanted.push(recipient);
		}
	}
	return wanted;
}

/** A todo as a mail lists it, without the recipient's link. */
async function mailed(
	deps: NotifyDeps,
	resolve: ReturnType<typeof handleResolver>,
	stored: Stored,
): Promise<MailedTodo> {
	const row = stored.todo;
	const protocol = await deps.protocol(row.originProtocolId);
	return {
		id: row.id,
		text: row.body.split("\n")[0]!,
		status: row.status as TodoStatus,
		due: row.due,
		assignees: (await assigneesOf(resolve, row.assignees)).map(
			(assignee) => assignee.name,
		),
		protocol: protocol ?? { title: "", date: row.createdOn },
		draft: row.draft,
	};
}

const linked = (
	deps: NotifyDeps,
	item: MailedTodo,
	recipient: Recipient,
): MailedTodo =>
	recipient.userId === undefined
		? item
		: {
				...item,
				url: new URL(`/x/builtin/todos/${item.id}`, deps.baseUrl).href,
			};

const reminderKey = (row: { todoId: string; anchor: string; kind: string }) =>
	JSON.stringify([row.todoId, row.anchor, row.kind]);

/**
 * The scheduled reminders that are due and not yet logged, one digest per recipient. The log rows and the
 * mail belong to one transaction: a mail that cannot be queued leaves no row, and a second instance waits at
 * the unique key and then finds nothing left. `runId` names the run, so a repeated run queues nothing twice.
 */
export async function scanReminders(
	deps: NotifyDeps,
	runId: string,
): Promise<{ mails: number }> {
	const found = await senders(deps);
	if (found === undefined) return { mails: 0 };
	const { people, mail } = found;
	const global = await deps.settings();
	const rows = await deps.db
		.select({ id: todo.id })
		.from(todo)
		.where(inArray(todo.status, [...UNRESOLVED]));
	const stored = await load(
		deps.db,
		rows.map((row) => row.id),
	);
	const resolve = handleResolver(people);
	const now = deps.now();
	const batches = new Map<
		string,
		{
			recipient: Recipient;
			entries: { item: MailedTodo; due: DueReminder[] }[];
		}
	>();
	for (const entry of stored.values()) {
		const row = entry.todo;
		const settings = effectiveSettings(
			global,
			await deps.typeSettings(row.typeId),
		);
		if (!settings.enabled || row.assignees.length === 0) continue;
		const timeZone = await deps.timeZone({
			protocolId: row.originProtocolId,
			typeId: row.typeId,
		});
		const due = dueReminders(row, settings, timeZone, now);
		if (due.length === 0) continue;
		const recipients = await recipientsOf(deps, people, resolve, row.assignees);
		const item = await mailed(deps, resolve, entry);
		for (const recipient of recipients) {
			const key = `person:${recipient.personId}`;
			let batch = batches.get(key);
			if (batch === undefined) {
				batch = { recipient, entries: [] };
				batches.set(key, batch);
			}
			batch.entries.push({ item, due });
		}
	}
	let mails = 0;
	for (const [recipientKey, { recipient, entries }] of batches) {
		// Asked before the transaction, which holds a connection, and only about what was not sent yet.
		const sent = await deps.db
			.select()
			.from(todoReminderLog)
			.where(eq(todoReminderLog.recipientKey, recipientKey));
		const logged = new Set(sent.map(reminderKey));
		const withheld = new Set<string>();
		for (const { item, due } of entries) {
			const fresh = due.some(
				({ anchor, kind }) =>
					!logged.has(reminderKey({ todoId: item.id, anchor, kind })),
			);
			if (
				fresh &&
				(await deps.withheld({
					todoId: item.id,
					personId: recipient.personId,
					kind: "digest",
				}))
			) {
				withheld.add(item.id);
			}
		}
		await deps.db.transaction(async (tx) => {
			const fresh: MailedTodo[] = [];
			for (const { item, due } of entries) {
				const logged = await tx
					.insert(todoReminderLog)
					.values(
						due.map(({ anchor, kind }) => ({
							todoId: item.id,
							anchor,
							kind,
							recipientKey,
							sentAt: now.toString(),
						})),
					)
					.onConflictDoNothing()
					.returning();
				// A withheld reminder is logged like a sent one, so that it does not come back an hour later.
				if (logged.length > 0 && !withheld.has(item.id)) {
					fresh.push(linked(deps, item, recipient));
				}
			}
			if (fresh.length === 0) return;
			const message = await reminderMail(fresh, {
				locale: recipient.locale,
				kind: "digest",
			});
			await mail.sendMail({
				to: recipient.email,
				subject: message.subject,
				text: message.text,
				locale: recipient.locale,
				idempotencyKey: `todos-reminders:${recipientKey}:${runId}`,
			});
			mails += 1;
		});
	}
	return { mails };
}

/** What a one-off reminder's job holds. */
export interface OneOff {
	protocolId: string;
	todoId: string;
	/** The instant it was scheduled for. */
	instant: string;
}

/** The instant a protocol's one-off reminder of a todo stands for now, if it still asks for one. */
export async function oneOffInstant(
	deps: NotifyDeps,
	stored: Stored,
	protocolId: string,
	draftedAt: string | null,
): Promise<Temporal.Instant | undefined> {
	const occurrence = stored.occurrences.findLast(
		(entry) => entry.protocolId === protocolId && entry.remind !== undefined,
	);
	if (occurrence === undefined) return undefined;
	const settings = effectiveSettings(
		await deps.settings(),
		await deps.typeSettings(stored.todo.typeId),
	);
	return reminderInstant(occurrence.remind!, {
		draftedAt,
		sendTime: settings.sendTime,
		timeZone: await deps.timeZone({ protocolId, typeId: occurrence.typeId }),
	});
}

/**
 * Sends a one-off reminder, unless the todo is gone or done, or its protocol asks for another time now. The
 * key holds the instant, so a repeated or recreated job mails nobody twice.
 */
export async function sendOneOff(
	deps: NotifyDeps,
	job: OneOff,
	draftedAt: string | null,
): Promise<void> {
	const found = await senders(deps);
	if (found === undefined) return;
	const { people, mail } = found;
	const stored = (await load(deps.db, [job.todoId])).get(job.todoId);
	if (
		stored === undefined ||
		!(UNRESOLVED as readonly string[]).includes(stored.todo.status)
	) {
		return;
	}
	const instant = await oneOffInstant(deps, stored, job.protocolId, draftedAt);
	if (instant?.toString() !== job.instant) return;
	const resolve = handleResolver(people);
	const item = await mailed(deps, resolve, stored);
	for (const recipient of await recipientsOf(
		deps,
		people,
		resolve,
		stored.todo.assignees,
	)) {
		const { personId } = recipient;
		if (await deps.withheld({ todoId: job.todoId, personId, kind: "one-off" }))
			continue;
		const message = await reminderMail([linked(deps, item, recipient)], {
			locale: recipient.locale,
			kind: "one-off",
		});
		await mail.sendMail({
			to: recipient.email,
			subject: message.subject,
			text: message.text,
			locale: recipient.locale,
			idempotencyKey: `todos-remind:${job.protocolId}:${job.todoId}:${job.instant}:person:${recipient.personId}`,
		});
	}
}
