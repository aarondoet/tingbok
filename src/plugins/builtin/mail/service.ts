/*
 * The mail queue of `builtin:mail`. Every mail is one row of `mail_delivery`, written with its idempotency
 * key: a repeated key (a redelivered publication event, a caller that retries) finds the row and sends
 * nothing again. Rows are queued in one transaction with their audit entries; the send jobs are enqueued
 * after the commit, keyed, so a lost enqueue is repaired when the same key is queued again. A send claims
 * its row under a row lock before it talks to the mail server, so two deliveries of one job send once.
 */
import { eq, inArray, lt, desc } from "drizzle-orm";
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	parseTarget,
	planRecipients,
	type OmittedRecipient,
	type PeopleDirectory,
	type RecipientEntry,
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
import { type AccessLevel, DEFAULT_LOCALE } from "./types.ts";
import type {
	MailTransport,
	OutgoingAttachment,
	SmtpSettings,
} from "./transport.ts";

/** A send is tried this many times before it is marked failed; a failed mail can be sent again by hand. */
export const MAX_ATTEMPTS = 5;

/** The longest text the queue keeps for a reason or an error. */
const MAX_ERROR_LENGTH = 500;

/** A file of a new mail, before it is stored. */
export type NewFile = {
	filename: string;
	content: Uint8Array;
	contentType: string;
};

/** A mail to queue. A state other than `queued` makes the row final when it is written. */
export type NewMail = {
	kind: DeliveryKind;
	idempotencyKey: string;
	to: string;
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
		actor: { kind: "system" };
	}): Promise<{ bytes: Uint8Array; filename: string } | undefined>;
}

/** The services of the queue: the plugin's context, or fakes in tests. */
export type MailDeps = {
	db: PluginDb;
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
	/** The configured SMTP server; `undefined` when mail is not configured. */
	smtp: () => Promise<SmtpSettings | undefined>;
	transport: (settings: SmtpSettings) => MailTransport;
	/** The global settings the queue reads. */
	global: () => Promise<{
		sendsPerMinute: number;
		deliveryLogRetentionDays: number;
	}>;
	typeConfig: (typeId: string) => Promise<TypeConfig>;
	protocols: ProtocolsLike;
	/** The people registry, when `builtin:people` is enabled. */
	people: () => PeopleDirectory | undefined;
};

/** Thrown when a mail is queued or sent while no SMTP server is configured. */
export class MailNotConfiguredError extends Error {
	override name = "MailNotConfiguredError";
	constructor() {
		super(
			"Mail is not configured: the SMTP server or the sender address is missing",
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

	const rows: (typeof delivery.$inferInsert)[] = [];
	for (const mail of mails) {
		if (existing.has(mail.idempotencyKey)) continue;
		const id = deps.newId();
		const state = mail.state;
		const attachments: AttachmentRef[] = [];
		for (const [index, file] of (mail.files ?? []).entries()) {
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
			toAddress: mail.to,
			subject: mail.subject,
			bodyText: keepsBody ? (mail.text ?? null) : null,
			bodyHtml: keepsBody ? (mail.html ?? null) : null,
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

	if (rows.length > 0) {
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
						to: row.toAddress,
						protocolId: row.protocolId,
						access: row.access,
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
): Promise<OutgoingAttachment[]> {
	const files: OutgoingAttachment[] = [];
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
		const settings = await deps.smtp();
		if (settings === undefined) throw new MailNotConfiguredError();
		const attachments = await readFiles(deps, claimed.attachments ?? []);
		await deps.transport(settings).send({
			to: claimed.toAddress,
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
		idempotencyKey: string;
		to: string;
		subject: string;
		text?: string;
		html?: string;
		files?: NewFile[];
		locale?: string;
		requestedBy?: string;
	},
): Promise<{ deliveryId: string; state: DeliveryState; duplicate: boolean }> {
	if (parseTarget(input.to)?.kind !== "address") {
		throw new MailInputError("The recipient is not an email address");
	}
	if (input.subject.trim() === "") {
		throw new MailInputError("A mail needs a subject");
	}
	if (input.text === undefined && input.html === undefined) {
		throw new MailInputError("A mail needs a text or an HTML body");
	}
	if ((await deps.smtp()) === undefined) throw new MailNotConfiguredError();
	const [row] = await queueMails(deps, [
		{
			kind: input.kind,
			state: "queued",
			idempotencyKey: input.idempotencyKey,
			to: input.to.trim().toLowerCase(),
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
	/* v8 ignore start -- the row was inserted or found by its key just now; the retention is at least a day, so the purge cannot remove it before this read */
	if (row === undefined)
		throw new MailInputError("The mail could not be queued");
	/* v8 ignore stop -- the end of the guard above */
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

	const plan = await planRecipients(
		config.recipients,
		deps.people(),
		DEFAULT_LOCALE,
	);
	const publishedAt = isoOf(protocol.publishedAt);
	const typeName = (await deps.protocols.getType(input.typeId))?.name ?? "";
	const base = {
		kind: "publish" as const,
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
				actor: { kind: "system" },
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
	to: string;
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
		to: row.toAddress,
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
