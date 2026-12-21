/*
 * The webhook logic, with its dependencies injected (§10.7):
 *
 * - `fanOut` runs in the outbox handler `core:webhooks`: for each event it creates one delivery per
 *   enabled endpoint that subscribes to the event, and queues each delivery's job, in one transaction.
 *   The unique key (endpoint, event) makes a repeated fan-out create nothing new (at least once).
 * - `deliverOne` runs in the delivery job. A delivery that is no longer pending is skipped. The
 *   `webhook.dispatch` hook may veto it (recorded as `vetoed`, not retried). Otherwise the body is signed
 *   and posted to the approved address; a 2xx answer marks it delivered, anything else is recorded and
 *   rethrown so the job retries, and the last attempt marks it dead.
 * - `redeliverOne` puts a delivery back to pending with a fresh attempt count and queues its job.
 * - `purgeOld` removes the log's rows older than the retention.
 */
import type { OutboundPolicy } from "../http/outbound-policy.ts";
import { and, eq, lt, ne } from "drizzle-orm";
import { HookAbort, type Hooks } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import { webhookDelivery } from "../db/schema/index.ts";
import type { Jobs } from "../jobs/types.ts";
import { deriveKeyText } from "../config/derive.ts";
import { openWebhookSecret } from "./secret.ts";
import { signBody } from "./sign.ts";
import { postPinned, type PinnedResponse } from "../http/pinned-post.ts";
import {
	resolveOutboundTarget,
	type Resolver,
	type OutboundTarget,
} from "../http/outbound-target.ts";
import { typeOfCoreEvent } from "./events.ts";

/** The outbox handler's name; it keys the outbox's deliveries, so it never changes. */
export const WEBHOOK_HANDLER = "core:webhooks";
/** The delivery job, keyed by the delivery id. */
export const DELIVER_JOB = "core:webhooks/deliver";
/** The daily purge of old deliveries. */
export const PURGE_JOB = "core:webhooks/purge";
/** Daily, in the instance zone, after the outbox cleanup. */
export const PURGE_CRON = "50 3 * * *";
/** Attempts per delivery, the outbox's policy (§10.2). */
export const DELIVER_RETRY_LIMIT = 8;
/** How long the log keeps a delivery (its payload included), in days (decided 2026-12-15). */
export const RETENTION_DAYS = 90;
/** How long an error message may be, in characters. */
const MAX_ERROR_LENGTH = 2000;

export type WebhookDeps = {
	database: Database;
	jobs: Pick<Jobs, "enqueue">;
	hooks: Pick<Hooks, "run">;
	clock: () => Temporal.Instant;
	/** The instance's settings key (`SETTINGS_ENCRYPTION_KEY`), from which the secret key is derived. */
	settingsKey: Uint8Array;
	policy: OutboundPolicy;
	/** The public base URL (`PUBLIC_URL`), for the links the payloads carry. */
	publicUrl: string;
	/** Sends one request; a test replaces it. The production request connects to the approved address. */
	post?: (
		target: OutboundTarget,
		options: Parameters<typeof postPinned>[1],
	) => Promise<PinnedResponse>;
	resolve?: Resolver;
};

/** The body a receiver gets: `{ id, type, at, data }` (§10.7). */
export type WebhookBody = {
	id: string;
	type: string;
	at: string;
	data: unknown;
};

/** The key that seals the endpoint secrets, derived from the settings key (never the key itself). */
export function secretKeyOf(settingsKey: Uint8Array): Uint8Array {
	return Buffer.from(
		deriveKeyText(settingsKey, "tingbok/webhook-secret"),
		"base64url",
	);
}

/** Whether a receiver answered with a success status. */
export function isSuccess(status: number): boolean {
	return status >= 200 && status < 300;
}

/**
 * Creates one delivery per enabled endpoint subscribed to the event and queues their jobs. `data` is
 * the body's `data` already built for the receiver; the event's type is the subscription name.
 */
export async function fanOut(
	{ database, jobs }: Pick<WebhookDeps, "database" | "jobs" | "clock">,
	event: { id: string; name: string; createdAt: Temporal.Instant },
	data: unknown,
): Promise<number> {
	const type = typeOfCoreEvent(event.name) ?? event.name;
	return database.transaction(async (tx: Transaction) => {
		const endpoints = await tx.query.webhookEndpoint.findMany({
			where: { enabled: true },
		});
		const subscribers = endpoints.filter((endpoint) =>
			endpoint.events.includes(type),
		);
		let created = 0;
		for (const endpoint of subscribers) {
			const body: WebhookBody = {
				id: event.id,
				type,
				at: event.createdAt.toString(),
				data,
			};
			const [row] = await tx
				.insert(webhookDelivery)
				.values({
					endpointId: endpoint.id,
					eventId: event.id,
					eventName: event.name,
					payload: body,
				})
				.onConflictDoNothing({
					target: [webhookDelivery.endpointId, webhookDelivery.eventId],
				})
				.returning({ id: webhookDelivery.id });
			if (!row) continue;
			created += 1;
			await jobs.enqueue(
				DELIVER_JOB,
				{ deliveryId: row.id },
				{
					tx,
					singletonKey: row.id,
				},
			);
		}
		return created;
	});
}

/** The outcome of one delivery attempt, for the job's retry decision. */
export type DeliveryOutcome = "delivered" | "vetoed" | "skipped";

/**
 * Runs one attempt of a pending delivery. Throws when the receiver did not accept the body (the job
 * retries); `final` marks the last attempt, after which the delivery is dead.
 */
export async function deliverOne(
	deps: WebhookDeps,
	deliveryId: string,
	run: { attempt: number; final: boolean },
): Promise<DeliveryOutcome> {
	const delivery = await deps.database.query.webhookDelivery.findFirst({
		where: { id: deliveryId },
		with: { endpoint: true },
	});
	if (!delivery || delivery.state !== "pending") return "skipped";
	const { endpoint } = delivery;
	const body = delivery.payload as WebhookBody;
	const type = body.type;

	try {
		await deps.hooks.run("webhook.dispatch", {
			event: type,
			webhookId: endpoint.id,
		});
	} catch (caught) {
		if (!(caught instanceof HookAbort)) throw caught;
		await deps.database
			.update(webhookDelivery)
			.set({
				state: "vetoed",
				lastError: caught.reason.key.slice(0, MAX_ERROR_LENGTH),
				updatedAt: deps.clock(),
			})
			.where(eq(webhookDelivery.id, deliveryId));
		return "vetoed";
	}

	try {
		const target = await resolveOutboundTarget(endpoint.url, {
			policy: deps.policy,
			...(deps.resolve ? { resolve: deps.resolve } : {}),
		});
		const secret = openWebhookSecret(
			secretKeyOf(deps.settingsKey),
			endpoint.id,
			endpoint.secretSealed,
		);
		const text = JSON.stringify(body);
		const timestamp = Math.floor(deps.clock().epochMilliseconds / 1000);
		const send = deps.post ?? postPinned;
		const response = await send(target, {
			headers: {
				"content-type": "application/json",
				"user-agent": "Tingbok",
				"x-event-id": body.id,
				"x-timestamp": String(timestamp),
				"x-signature": signBody(secret, timestamp, text),
			},
			body: text,
		});
		const now = deps.clock();
		if (!isSuccess(response.status)) {
			throw new Error(`The receiver answered ${response.status}`);
		}
		await deps.database
			.update(webhookDelivery)
			.set({
				state: "delivered",
				attempts: delivery.attempts + 1,
				lastStatus: response.status,
				responseSnippet: response.snippet,
				lastError: null,
				deliveredAt: now,
				updatedAt: now,
			})
			.where(eq(webhookDelivery.id, deliveryId));
		return "delivered";
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await deps.database
			.update(webhookDelivery)
			.set({
				state: run.final ? "dead" : "pending",
				attempts: delivery.attempts + 1,
				lastError: message.slice(0, MAX_ERROR_LENGTH),
				updatedAt: deps.clock(),
			})
			.where(eq(webhookDelivery.id, deliveryId));
		throw error;
	}
}

/**
 * Puts a delivery back to pending with a fresh attempt count and queues its job, in the caller's
 * transaction. Returns false for an unknown delivery or one that is already pending.
 */
export async function redeliverIn(
	tx: Transaction,
	{ jobs, clock }: Pick<WebhookDeps, "jobs" | "clock">,
	deliveryId: string,
	endpointId?: string,
): Promise<boolean> {
	const rows = await tx
		.update(webhookDelivery)
		.set({
			state: "pending",
			attempts: 0,
			lastError: null,
			deliveredAt: null,
			updatedAt: clock(),
		})
		.where(
			and(
				eq(webhookDelivery.id, deliveryId),
				ne(webhookDelivery.state, "pending"),
				...(endpointId ? [eq(webhookDelivery.endpointId, endpointId)] : []),
			),
		)
		.returning({ id: webhookDelivery.id });
	if (rows.length === 0) return false;
	await jobs.enqueue(
		DELIVER_JOB,
		{ deliveryId },
		{
			tx,
			singletonKey: deliveryId,
		},
	);
	return true;
}

/** `redeliverIn` in its own transaction. */
export function redeliverOne(
	deps: Pick<WebhookDeps, "database" | "jobs" | "clock">,
	deliveryId: string,
	endpointId?: string,
): Promise<boolean> {
	return deps.database.transaction((tx) =>
		redeliverIn(tx, deps, deliveryId, endpointId),
	);
}

/** Removes the deliveries older than the retention. Returns how many were removed. */
export async function purgeOld(
	database: Database,
	clock: () => Temporal.Instant,
): Promise<number> {
	const cutoff = clock().subtract({ hours: RETENTION_DAYS * 24 });
	const removed = await database
		.delete(webhookDelivery)
		.where(lt(webhookDelivery.createdAt, cutoff))
		.returning({ id: webhookDelivery.id });
	return removed.length;
}
