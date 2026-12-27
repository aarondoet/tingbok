/*
 * The mail queue of `builtin:mail`. Every mail is one row of `mail_delivery`, written with its idempotency
 * key: a repeated key (a redelivered publication event, a caller that retries) finds the row and sends
 * nothing again. Rows are queued in one transaction with their audit entries; the send jobs are enqueued
 * after the commit, keyed, so a lost enqueue is repaired when the same key is queued again. A send claims
 * its row under a row lock before it talks to the mail server, so two deliveries of one job send once.
 */
import { eq, inArray, lt, desc } from "drizzle-orm";
import * as v from "valibot";
import {
	HookAbort,
	type PluginDb,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	parseTarget,
	planRecipients,
	type OmittedRecipient,
	type PeopleDirectory,
	type Plan,
	type RecipientEntry,
	type RecipientTypes,
} from "./recipients.ts";
import {
	type AttachmentRef,
	type DeliveryKind,
	type DeliveryState,
	delivery,
} from "./schema.ts";
import {
	pickTemplate,
	renderTemplate,
	type TemplateSettings,
} from "./templates.ts";
import {
	type AccessLevel,
	type MailAttachment,
	type MailBeforeQueue,
	type MailDelivery,
	type MailFailed,
} from "./types.ts";
import type { Sender } from "./transport.ts";

/** A send is tried this many times before it is marked failed; a failed mail can be sent again by hand. */
export const MAX_ATTEMPTS = 5;

/** The longest text the queue keeps for a reason or an error. */
const MAX_ERROR_LENGTH = 500;

/** A file of a new mail, before it is stored. */
export type NewFile = MailAttachment;

/** The sender of the plugin's own mails: published protocols, rules and test mails. */
export const SELF: PluginId = "builtin:mail";

/** A mail to queue. A state other than `queued` makes the row final when it is written. */
export type NewMail = {
	kind: DeliveryKind;
	sender: PluginId;
	idempotencyKey: string;
	to: string;
	cc?: string[];
	replyTo?: string;
	subject: string;
	text?: string;
	html?: string;
	files?: NewFile[];
	state: Extract<DeliveryState, "queued" | "omitted" | "dry-run" | "failed">;
	lastError?: string;
	locale?: string;
	access?: AccessLevel;
	protocolId?: string;
	typeId?: string;
	publishedAt?: string;
	personId?: string;
	requestedBy?: string;
};

/** The type settings the queue reads, as the settings store them (already validated). */
export type TypeConfig = {
	recipients: RecipientEntry[];
	dryRun: boolean;
	templates: TemplateSettings;
};

/** The protocol reads a publication needs (`ctx.protocols`). */
export interface ProtocolsLike {
	get(protocolId: string): Promise<
		| {
				id: string;
				typeId: string;
				slug: string;
				title?: string;
				date: Temporal.PlainDate | Temporal.PlainDateTime;
				publishedAt?: Temporal.Instant;
		  }
		| undefined
	>;
	getType(typeId: string): Promise<{ name: string } | undefined>;
	/** The public text of a protocol (the version a public reader sees); `undefined` when there is none. */
	readText(
		protocolId: string,
		options: { version: "public" },
	): Promise<string | undefined>;
	exportPdf(input: {
		protocolId: string;
		version: AccessLevel;
	}): Promise<{ bytes: Uint8Array; filename: string } | undefined>;
}

/** The protocol an invitation is about, as its iCalendar text needs it. */
export type InvitationProtocol = {
	id: string;
	title: string;
	date: Temporal.PlainDate | Temporal.PlainDateTime;
};

/** The services of the queue: the plugin's context, or fakes in tests. */
export type MailDeps = {
	db: PluginDb;
	/**
	 * The iCalendar text of an invitation to a protocol: an event at the protocol's date and time. `undefined` when
	 * no calendar plugin runs, so the invitation goes out without an ICS.
	 */
	invitationIcs: (protocol: InvitationProtocol) => Promise<string | undefined>;
	storage: ServerContext["storage"];
	rateLimit: ServerContext["rateLimit"];
	now: () => Temporal.Instant;
	newId: () => string;
	audit: (
		tx: PluginDb,
		entry: { action: string; subject: string; data: Record<string, unknown> },
	) => Promise<void>;
	/** Enqueues the send job of a mail, to start at the instant. */
	enqueue: (deliveryId: string, startAfter: Temporal.Instant) => Promise<void>;
	/** What sends the mails: the SMTP server or the chosen plugin's transport; `undefined` when mail is not set up. */
	transport: () => Promise<Sender | undefined>;
	/** The global settings the queue reads. */
	global: () => Promise<{
		sendsPerMinute: number;
		deliveryLogRetentionDays: number;
	}>;
	typeConfig: (typeId: string) => Promise<TypeConfig>;
	protocols: ProtocolsLike;
	/** The people registry, when `builtin:people` is enabled. */
	people: () => PeopleDirectory | undefined;
	/** The recipients other plugins registered. */
	recipientTypes: RecipientTypes;
	/**
	 * Runs `mail.before-queue` for a new mail and returns it after the handlers' patches, or the reason of a
	 * veto. It runs before anything is stored, outside any transaction (its handlers are time-limited).
	 */
	beforeQueue: (
		mail: MailBeforeQueue,
	) => Promise<MailBeforeQueue | { vetoed: string }>;
	/** Records `mail.sent` in the transaction of the status change, so it is delivered only if the change commits. */
	recordSent: (tx: PluginDb, payload: MailDelivery) => Promise<void>;
	/** Records `mail.failed` in the transaction of the status change. */
	recordFailed: (tx: PluginDb, payload: MailFailed) => Promise<void>;
};

/** The mail's own hook points (names without the plugin id), defined on its context. */
export function definePoints(ctx: Pick<ServerContext, "hooks">) {
	return {
		beforeQueue: ctx.hooks.defineHook(
			"mail.before-queue",
			v.object({
				kind: v.string(),
				sender: v.string(),
				to: v.string(),
				cc: v.optional(v.array(v.string())),
				replyTo: v.optional(v.string()),
				subject: v.string(),
				text: v.optional(v.string()),
				html: v.optional(v.string()),
				attachments: v.optional(
					v.array(
						v.object({
							filename: v.string(),
							content: v.instance(Uint8Array),
							contentType: v.string(),
						}),
					),
				),
				locale: v.optional(v.string()),
				protocolId: v.optional(v.string()),
				typeId: v.optional(v.string()),
				personId: v.optional(v.string()),
			}),
		),
		sent: ctx.hooks.defineHook(
			"mail.sent",
			v.object({
				deliveryId: v.string(),
				kind: v.string(),
				sender: v.optional(v.string()),
				protocolId: v.optional(v.string()),
				typeId: v.optional(v.string()),
				personId: v.optional(v.string()),
			}),
		),
		failed: ctx.hooks.defineHook(
			"mail.failed",
			v.object({
				deliveryId: v.string(),
				kind: v.string(),
				sender: v.optional(v.string()),
				protocolId: v.optional(v.string()),
				typeId: v.optional(v.string()),
				personId: v.optional(v.string()),
				final: v.boolean(),
			}),
		),
	};
}

const definedPoints = new WeakMap<
	Pick<ServerContext, "hooks">,
	ReturnType<typeof definePoints>
>();

/**
 * The hook services of `MailDeps`. `mail.before-queue` may patch or veto a new mail (a veto is a `HookAbort`,
 * reported as `vetoed` with its reason); `mail.sent` and `mail.failed` are recorded in the caller's transaction.
 */
export function mailHooks(
	ctx: Pick<ServerContext, "hooks">,
): Pick<MailDeps, "beforeQueue" | "recordSent" | "recordFailed"> {
	// A hook point can be defined once per plugin, but the services are built for every action call.
	let points = definedPoints.get(ctx);
	if (points === undefined) {
		points = definePoints(ctx);
		definedPoints.set(ctx, points);
	}
	return {
		beforeQueue: async (mail) => {
			try {
				// A `before` point returns the payload after the patches (typed `void` by the untyped handle).
				const patched: unknown = await ctx.hooks.run(
					points.beforeQueue as never,
					mail as never,
				);
				return patched as MailBeforeQueue;
			} catch (error) {
				if (error instanceof HookAbort) return { vetoed: error.reason.key };
				throw error;
			}
		},
		recordSent: async (tx, payload) => {
			await ctx.hooks.run(
				points.sent as never,
				payload as never,
				{
					tx,
				} as never,
			);
		},
		recordFailed: async (tx, payload) => {
			await ctx.hooks.run(
				points.failed as never,
				payload as never,
				{
					tx,
				} as never,
			);
		},
	};
}

/** The payload of `mail.before-queue` for a new mail. */
function beforeQueuePayload(mail: NewMail): MailBeforeQueue {
	return {
		kind: mail.kind,
		sender: mail.sender,
		to: mail.to,
		cc: mail.cc,
		replyTo: mail.replyTo,
		subject: mail.subject,
		text: mail.text,
		html: mail.html,
		attachments: mail.files,
		locale: mail.locale,
		protocolId: mail.protocolId,
		typeId: mail.typeId,
		personId: mail.personId,
	};
}

/** The payload of `mail.sent` and `mail.failed` for a row: no address, no error text. */
function deliveryEvent(row: Row): MailDelivery {
	return {
		deliveryId: row.id,
		kind: row.kind,
		sender: (row.sender as PluginId | null) ?? undefined,
		protocolId: row.protocolId ?? undefined,
		typeId: row.typeId ?? undefined,
		personId: row.personId ?? undefined,
	};
}

/** Thrown when a mail is queued or sent while mail is not set up. */
export class MailNotConfiguredError extends Error {
	override name = "MailNotConfiguredError";
	constructor() {
		super(
			"Mail is not configured: the SMTP server or the sender address is missing, or the plugin that sends the mails does not run or lacks its settings",
		);
	}
}

/** ISO text of an instant (UTC, milliseconds), ordered as text. */
export function isoOf(instant: Temporal.Instant): string {
	return instant.toString({ smallestUnit: "millisecond" });
}

/** The wait before retry `attempt` (1 for the first retry): 60 s, doubling, at most an hour. */
export function backoffSeconds(attempt: number): number {
	return Math.min(3600, 60 * 2 ** Math.max(0, attempt - 1));
}

/**
 * The text a failure keeps on its row: the error's name, message and code (a connection refused has a code and
 * sometimes no message), so the log always says what went wrong.
 */
function errorText(error: unknown): string {
	if (!(error instanceof Error))
		return String(error).slice(0, MAX_ERROR_LENGTH);
	const code = (error as { code?: unknown }).code;
	const parts = [
		error.name,
		error.message,
		typeof code === "string" ? code : "",
	];
	return parts
		.filter((part) => part !== "" && part !== "Error")
		.join(": ")
		.slice(0, MAX_ERROR_LENGTH);
}

/** An address as it is stored and sent to. Throws for text that is none. */
function addressOf(typed: string, refusal: string): string {
	const parsed = parseTarget(typed);
	if (parsed?.kind !== "address") throw new MailInputError(refusal);
	return parsed.address;
}

/** The checked addresses of a mail: each address gets it once. */
function addressesOf(
	mail: { to: string; cc?: string[]; replyTo?: string },
	refusal: string,
) {
	const to = addressOf(mail.to, refusal);
	const cc = new Set(mail.cc?.map((address) => addressOf(address, refusal)));
	cc.delete(to);
	return {
		to,
		...(cc.size > 0 ? { cc: [...cc] } : {}),
		...(mail.replyTo !== undefined
			? { replyTo: addressOf(mail.replyTo, refusal) }
			: {}),
	};
}

/** The state a row is written in, and whether it still needs a send. */
function isPending(state: DeliveryState): boolean {
	return state === "queued";
}

/**
 * Queues mails in one transaction with their audit entries. A key that already has a row keeps its row
 * and its state, and its files are not written again. The files of a new mail are stored before the row
 * names them. Returns each key's row as it is now, so the caller enqueues the queued ones after the commit.
 */
export async function queueMails(
	deps: MailDeps,
	mails: NewMail[],
): Promise<{ id: string; state: DeliveryState; created: boolean }[]> {
	const keys = mails.map((mail) => mail.idempotencyKey);
	const known = await deps.db
		.select({ key: delivery.idempotencyKey })
		.from(delivery)
		.where(inArray(delivery.idempotencyKey, keys));
	const existing = new Set(known.map((row) => row.key));
	const now = isoOf(deps.now());
	const created = new Set<string>();

	// The hook runs first, for every new mail: a veto or a bad recipient leaves no file and no row behind.
	const accepted: { mail: NewMail; content: MailBeforeQueue }[] = [];
	const vetoed: { mail: NewMail; reason: string }[] = [];
	for (const mail of mails) {
		if (existing.has(mail.idempotencyKey)) continue;
		const decided = await deps.beforeQueue(beforeQueuePayload(mail));
		if ("vetoed" in decided) {
			vetoed.push({ mail, reason: decided.vetoed });
			continue;
		}
		// Only a mail that will be sent needs an address; an omitted or failed row keeps the recipient as written.
		const content =
			mail.state === "queued"
				? {
						...decided,
						cc: undefined,
						...addressesOf(
							decided,
							"A plugin set a recipient that is not an email address",
						),
					}
				: decided;
		accepted.push({ mail, content });
	}

	const rows: (typeof delivery.$inferInsert)[] = [];
	for (const { mail, content } of accepted) {
		const id = deps.newId();
		const state = mail.state;
		const attachments: AttachmentRef[] = [];
		for (const [index, file] of (content.attachments ?? []).entries()) {
			const key = `mail/${id}/${index}`;
			await deps.storage.put(key, file.content, {
				contentType: file.contentType,
			});
			attachments.push({
				key,
				filename: file.filename,
				contentType: file.contentType,
			});
		}
		// A mail keeps its body while it is pending or failed (a retry needs it); a sent or final mail drops it.
		const keepsBody = isPending(state) || state === "failed";
		rows.push({
			id,
			idempotencyKey: mail.idempotencyKey,
			kind: mail.kind,
			state,
			sender: mail.sender,
			toAddress: content.to,
			cc: content.cc ?? null,
			replyTo: content.replyTo ?? null,
			subject: content.subject,
			bodyText: keepsBody ? (content.text ?? null) : null,
			bodyHtml: keepsBody ? (content.html ?? null) : null,
			attachments: keepsBody && attachments.length > 0 ? attachments : null,
			locale: mail.locale ?? null,
			access: mail.access ?? null,
			protocolId: mail.protocolId ?? null,
			typeId: mail.typeId ?? null,
			publishedAt: mail.publishedAt ?? null,
			personId: mail.personId ?? null,
			requestedBy: mail.requestedBy ?? null,
			attempts: 0,
			lastError: mail.lastError ?? null,
			createdAt: now,
			updatedAt: now,
		});
	}

	if (rows.length > 0 || vetoed.length > 0) {
		await deps.db.transaction(async (tx) => {
			for (const row of rows) {
				const [inserted] = await tx
					.insert(delivery)
					.values(row)
					.onConflictDoNothing({ target: delivery.idempotencyKey })
					.returning({ id: delivery.id, state: delivery.state });
				if (inserted === undefined) continue;
				created.add(row.idempotencyKey);
				await deps.audit(tx, {
					action: inserted.state,
					subject: inserted.id,
					data: {
						kind: row.kind,
						sender: row.sender,
						to: row.toAddress,
						...(row.cc ? { cc: row.cc } : {}),
						protocolId: row.protocolId,
						access: row.access,
					},
				});
			}
			// A vetoed mail has no row; its audit names the kind and the reason, not the subject's key.
			for (const { mail, reason } of vetoed) {
				await deps.audit(tx, {
					action: "vetoed",
					subject: mail.kind,
					data: {
						kind: mail.kind,
						sender: mail.sender,
						to: mail.to,
						protocolId: mail.protocolId,
						typeId: mail.typeId,
						reason,
					},
				});
			}
		});
	}

	const current = await deps.db
		.select({
			id: delivery.id,
			key: delivery.idempotencyKey,
			state: delivery.state,
		})
		.from(delivery)
		.where(inArray(delivery.idempotencyKey, keys));
	return current.map((row) => ({
		id: row.id,
		state: row.state as DeliveryState,
		created: created.has(row.key),
	}));
}

/** Enqueues the send job of every queued mail among the rows. */
export async function dispatch(
	deps: MailDeps,
	rows: readonly { id: string; state: DeliveryState }[],
): Promise<void> {
	const now = deps.now();
	for (const row of rows) {
		if (row.state === "queued") await deps.enqueue(row.id, now);
	}
}

/**
 * The instant the purge of a day runs: 03:30 UTC, so the purge runs at the same time on every instance and a
 * day's run is one keyed job.
 */
export function purgeSlot(day: Temporal.PlainDate): Temporal.Instant {
	return day
		.toPlainDateTime({ hour: 3, minute: 30 })
		.toZonedDateTime("UTC")
		.toInstant();
}

/** The first day whose purge has not yet passed at `now`. */
export function nextPurgeDay(now: Temporal.Instant): Temporal.PlainDate {
	const today = now.toZonedDateTimeISO("UTC").toPlainDate();
	return Temporal.Instant.compare(purgeSlot(today), now) >= 0
		? today
		: today.add({ days: 1 });
}

/** Removes the log's rows past the retention, with their files. Runs once a day, as the `purge` job. */
export async function purgeExpired(deps: MailDeps): Promise<number> {
	const { deliveryLogRetentionDays: days } = await deps.global();
	const cutoff = isoOf(deps.now().subtract({ hours: days * 24 }));
	const old = await deps.db
		.select({ id: delivery.id, attachments: delivery.attachments })
		.from(delivery)
		.where(lt(delivery.createdAt, cutoff))
		.limit(500);
	if (old.length === 0) return 0;
	await deps.db.transaction(async (tx) => {
		await tx.delete(delivery).where(
			inArray(
				delivery.id,
				old.map((row) => row.id),
			),
		);
	});
	for (const row of old) {
		for (const file of row.attachments ?? [])
			await deps.storage.delete(file.key);
	}
	return old.length;
}

/** The mail's files, read from storage in the order they were attached. */
async function readFiles(
	deps: MailDeps,
	refs: readonly AttachmentRef[],
): Promise<MailAttachment[]> {
	const files: MailAttachment[] = [];
	for (const ref of refs) {
		const content = await deps.storage.get(ref.key);
		if (content === undefined) {
			throw new Error(`The file of the mail is missing (${ref.key})`);
		}
		files.push({
			filename: ref.filename,
			content,
			contentType: ref.contentType,
		});
	}
	return files;
}

type Row = typeof delivery.$inferSelect;

/** Records that a send failed: retried with backoff, or final once the attempts are used up. */
async function markFailed(deps: MailDeps, row: Row, message: string) {
	const now = deps.now();
	const exhausted = row.attempts >= MAX_ATTEMPTS;
	const retryAt = now.add({ seconds: backoffSeconds(row.attempts) });
	const updatedAt = isoOf(now);
	await deps.db.transaction(async (tx) => {
		await tx
			.update(delivery)
			.set(
				exhausted
					? {
							state: "failed",
							lastError: message,
							nextAttemptAt: null,
							updatedAt,
						}
					: {
							state: "queued",
							lastError: message,
							nextAttemptAt: isoOf(retryAt),
							updatedAt,
						},
			)
			.where(eq(delivery.id, row.id));
		await deps.audit(tx, {
			action: exhausted ? "failed" : "retry-scheduled",
			subject: row.id,
			data: {
				to: row.toAddress,
				attempts: row.attempts,
				protocolId: row.protocolId,
			},
		});
		await deps.recordFailed(tx, { ...deliveryEvent(row), final: exhausted });
	});
	if (!exhausted) await deps.enqueue(row.id, retryAt);
}

/** Records that a mail was accepted by the server: its body and files are dropped. */
async function markSent(deps: MailDeps, row: Row) {
	const now = isoOf(deps.now());
	await deps.db.transaction(async (tx) => {
		await tx
			.update(delivery)
			.set({
				state: "sent",
				sentAt: now,
				updatedAt: now,
				lastError: null,
				bodyText: null,
				bodyHtml: null,
				attachments: null,
			})
			.where(eq(delivery.id, row.id));
		await deps.audit(tx, {
			action: "sent",
			subject: row.id,
			data: {
				to: row.toAddress,
				kind: row.kind,
				protocolId: row.protocolId,
			},
		});
		await deps.recordSent(tx, deliveryEvent(row));
	});
	for (const file of row.attachments ?? []) await deps.storage.delete(file.key);
}

/**
 * Sends one queued mail (the job of `send`). A mail that is not queued, or not due yet, is left alone. A
 * mail over the instance's send limit is due again when the window opens. A refused or failed send is
 * retried with backoff; the last error stays on the row.
 */
export async function sendQueued(
	deps: MailDeps,
	deliveryId: string,
): Promise<void> {
	const [peek] = await deps.db
		.select()
		.from(delivery)
		.where(eq(delivery.id, deliveryId));
	if (peek === undefined || peek.state !== "queued") return;
	const now = deps.now();
	if (peek.nextAttemptAt !== null && peek.nextAttemptAt > isoOf(now)) return;

	const { sendsPerMinute } = await deps.global();
	const decision = await deps.rateLimit.consume({
		key: "sends",
		limit: sendsPerMinute,
		windowSeconds: 60,
	});
	if (!decision.allowed) {
		await deps.enqueue(
			deliveryId,
			now.add({ seconds: decision.retryAfterSeconds }),
		);
		return;
	}

	// The row is locked while it is checked and claimed, so a second delivery finds it sending.
	const claimed = await deps.db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(delivery)
			.where(eq(delivery.id, deliveryId))
			.for("update");
		if (current === undefined || current.state !== "queued") return undefined;
		const attempts = current.attempts + 1;
		await tx
			.update(delivery)
			.set({ state: "sending", attempts, updatedAt: isoOf(now) })
			.where(eq(delivery.id, deliveryId));
		return { ...current, state: "sending" as const, attempts };
	});
	if (claimed === undefined) return;

	try {
		const transport = await deps.transport();
		if (transport === undefined) throw new MailNotConfiguredError();
		const attachments = await readFiles(deps, claimed.attachments ?? []);
		await transport.send({
			deliveryId: claimed.id,
			to: claimed.toAddress,
			cc: claimed.cc ?? [],
			...(claimed.replyTo !== null ? { replyTo: claimed.replyTo } : {}),
			subject: claimed.subject,
			...(claimed.bodyText !== null ? { text: claimed.bodyText } : {}),
			...(claimed.bodyHtml !== null ? { html: claimed.bodyHtml } : {}),
			attachments,
		});
	} catch (error) {
		await markFailed(deps, claimed, errorText(error));
		return;
	}
	await markSent(deps, claimed);
}

/**
 * Queues a mail for an address that is not a publication's (a call of another plugin, or a test mail).
 * A repeated key returns the first mail's row and sends nothing.
 */
export async function queueSend(
	deps: MailDeps,
	input: {
		kind: "send" | "test";
		sender: PluginId;
		idempotencyKey: string;
		to: string;
		cc?: string[];
		replyTo?: string;
		subject: string;
		text?: string;
		html?: string;
		files?: NewFile[];
		locale?: string;
		requestedBy?: string;
	},
): Promise<{ deliveryId: string; state: DeliveryState; duplicate: boolean }> {
	const addresses = addressesOf(input, "The recipient is not an email address");
	if (input.subject.trim() === "") {
		throw new MailInputError("A mail needs a subject");
	}
	if (input.text === undefined && input.html === undefined) {
		throw new MailInputError("A mail needs a text or an HTML body");
	}
	if ((await deps.transport()) === undefined)
		throw new MailNotConfiguredError();
	const [row] = await queueMails(deps, [
		{
			kind: input.kind,
			sender: input.sender,
			state: "queued",
			idempotencyKey: input.idempotencyKey,
			...addresses,
			subject: input.subject.trim(),
			...(input.text !== undefined ? { text: input.text } : {}),
			...(input.html !== undefined ? { html: input.html } : {}),
			...(input.files !== undefined ? { files: input.files } : {}),
			...(input.locale !== undefined ? { locale: input.locale } : {}),
			...(input.requestedBy !== undefined
				? { requestedBy: input.requestedBy }
				: {}),
		},
	]);
	// No row means a plugin vetoed the mail in `mail.before-queue`; the veto is in the audit log.
	if (row === undefined) throw new MailInputError("A plugin withheld the mail");
	await dispatch(deps, [row]);
	return { deliveryId: row.id, state: row.state, duplicate: !row.created };
}

/** Thrown for a caller's input the queue refuses. */
export class MailInputError extends Error {
	override name = "MailInputError";
}

/** The variables a template of a publication may use. */
function variablesOf(
	protocol: {
		id: string;
		slug: string;
		title?: string;
		date: Temporal.PlainDate | Temporal.PlainDateTime;
	},
	typeName: string,
	access: AccessLevel,
	address: string,
	locale: string,
) {
	return {
		protocol: {
			id: protocol.id,
			slug: protocol.slug,
			title: protocol.title ?? "",
			date: protocol.date.toString(),
		},
		type: { name: typeName },
		access,
		recipient: { address, locale },
	};
}

/**
 * Queues the mails of a publication: one per recipient, with the stored PDF of the recipient's version as
 * the attachment. Runs for the `after` event of `protocol.publish`, which is delivered at least once; the
 * keys make a repeated delivery queue nothing new. Only a published protocol is mailed, and a meeting type
 * without recipients is never mailed.
 */
export async function fanOutPublication(
	deps: MailDeps,
	input: { protocolId: string; typeId: string },
): Promise<void> {
	const protocol = await deps.protocols.get(input.protocolId);
	if (protocol === undefined || protocol.publishedAt === undefined) return;
	const config = await deps.typeConfig(input.typeId);
	if (config.recipients.length === 0) return;

	const plan = await planRecipients(config.recipients, {
		people: deps.people(),
		types: deps.recipientTypes,
		protocol: { protocolId: protocol.id, typeId: input.typeId },
	});
	const publishedAt = isoOf(protocol.publishedAt);
	const typeName = (await deps.protocols.getType(input.typeId))?.name ?? "";
	const base = {
		kind: "publish" as const,
		sender: SELF,
		protocolId: protocol.id,
		typeId: input.typeId,
		publishedAt,
	};

	// The stored PDF of each version, read once per publication.
	const pdfs = new Map<AccessLevel, Promise<NewFile | undefined>>();
	const pdfOf = (access: AccessLevel) => {
		const cached = pdfs.get(access);
		if (cached !== undefined) return cached;
		const file = deps.protocols
			.exportPdf({
				protocolId: protocol.id,
				version: access,
			})
			.then((pdf) =>
				pdf === undefined
					? undefined
					: {
							filename: `${protocol.slug}-${access}.pdf`,
							content: pdf.bytes,
							contentType: "application/pdf",
						},
			)
			.catch(() => undefined);
		pdfs.set(access, file);
		return file;
	};

	const mails: NewMail[] = plan.omitted.map((omitted: OmittedRecipient) => ({
		...base,
		idempotencyKey: `${protocol.id}:${publishedAt}:omitted:${omitted.target}`,
		to: omitted.target,
		subject: "",
		state: "omitted",
		lastError: omitted.reason,
	}));

	for (const recipient of plan.recipients) {
		const key = `${protocol.id}:${publishedAt}:${recipient.access}:${recipient.address}`;
		const person = recipient.personId ? { personId: recipient.personId } : {};
		const template = pickTemplate(config.templates, recipient.locale);
		if (template === undefined) {
			mails.push({
				...base,
				...person,
				idempotencyKey: key,
				to: recipient.address,
				subject: "",
				locale: recipient.locale,
				access: recipient.access,
				state: "failed",
				lastError: "no-template",
			});
			continue;
		}
		const variables = variablesOf(
			protocol,
			typeName,
			recipient.access,
			recipient.address,
			template.locale,
		);
		let subject: string;
		let body: string;
		try {
			subject = await renderTemplate(template.subject, variables);
			body = await renderTemplate(template.body, variables);
		} catch (error) {
			mails.push({
				...base,
				...person,
				idempotencyKey: key,
				to: recipient.address,
				subject: "",
				locale: template.locale,
				access: recipient.access,
				state: "failed",
				lastError: `template: ${errorText(error)}`,
			});
			continue;
		}
		const shared = {
			...base,
			...person,
			idempotencyKey: key,
			to: recipient.address,
			subject: subject.trim(),
			locale: template.locale,
			access: recipient.access,
		};
		if (config.dryRun) {
			mails.push({ ...shared, state: "dry-run" });
			continue;
		}
		const file = await pdfOf(recipient.access);
		if (file === undefined) {
			mails.push({ ...shared, state: "failed", lastError: "no-pdf" });
			continue;
		}
		mails.push({ ...shared, text: body, files: [file], state: "queued" });
	}

	const rows = await queueMails(deps, mails);
	await dispatch(deps, rows);
	reportFailures(plan);
}

/**
 * Throws when a plugin failed to name its recipients. The event that led here is then delivered again; the mails that
 * are queued already keep their keys and are not sent twice.
 */
export function reportFailures({ failures }: Pick<Plan, "failures">): void {
	if (failures.length > 0) {
		throw new AggregateError(failures, "A plugin could not name recipients");
	}
}

/**
 * Sends a failed mail again, from the first attempt. Only a mail that still has its body can be sent again:
 * a publication that had no PDF or no template has nothing to send.
 */
export async function retryFailed(
	deps: MailDeps,
	deliveryId: string,
	requestedBy: string | undefined,
): Promise<"queued" | "not-retryable" | "not-found"> {
	const outcome = await deps.db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(delivery)
			.where(eq(delivery.id, deliveryId))
			.for("update");
		if (current === undefined) return "not-found" as const;
		if (
			current.state !== "failed" ||
			(current.bodyText === null && current.bodyHtml === null)
		) {
			return "not-retryable" as const;
		}
		await tx
			.update(delivery)
			.set({
				state: "queued",
				attempts: 0,
				nextAttemptAt: null,
				lastError: null,
				requestedBy: requestedBy ?? null,
				updatedAt: isoOf(deps.now()),
			})
			.where(eq(delivery.id, deliveryId));
		await deps.audit(tx, {
			action: "retry-requested",
			subject: deliveryId,
			data: { to: current.toAddress },
		});
		return "queued" as const;
	});
	if (outcome === "queued") await deps.enqueue(deliveryId, deps.now());
	return outcome;
}

/** A row of the delivery log as the administrators see it (never its body). */
export type DeliveryView = {
	id: string;
	kind: DeliveryKind;
	state: DeliveryState;
	/** The plugin that sent it. */
	sender?: string;
	to: string;
	cc: string[];
	subject: string;
	attempts: number;
	lastError?: string;
	createdAt: string;
	sentAt?: string;
	retryable: boolean;
};

/** The newest rows of the log, optionally of one state. */
export async function listDeliveries(
	deps: MailDeps,
	options: { state?: DeliveryState; limit: number },
): Promise<DeliveryView[]> {
	const rows = await deps.db
		.select()
		.from(delivery)
		.where(
			options.state === undefined
				? undefined
				: eq(delivery.state, options.state),
		)
		.orderBy(desc(delivery.createdAt), desc(delivery.id))
		.limit(options.limit);
	return rows.map((row) => ({
		id: row.id,
		kind: row.kind as DeliveryKind,
		state: row.state as DeliveryState,
		...(row.sender !== null ? { sender: row.sender } : {}),
		to: row.toAddress,
		cc: row.cc ?? [],
		subject: row.subject,
		attempts: row.attempts,
		...(row.lastError !== null ? { lastError: row.lastError } : {}),
		createdAt: row.createdAt,
		...(row.sentAt !== null ? { sentAt: row.sentAt } : {}),
		retryable:
			row.state === "failed" &&
			(row.bodyText !== null || row.bodyHtml !== null),
	}));
}
