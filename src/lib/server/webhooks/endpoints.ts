/*
 * The webhook endpoints an administrator manages (§10.7): creating (the secret is returned once),
 * updating, rotating the secret, deleting, listing with their delivery counts, and the delivery log
 * with redelivery. Every change is audited in the transaction that makes it. The remote functions
 * check `core:webhook.manage` before they call these.
 */
import type { OutboundPolicy } from "../http/outbound-policy.ts";
import { count, eq } from "drizzle-orm";
import type { AuditRequest } from "../audit/log.ts";
import { auditWebhookChanged } from "../audit/core.ts";
import type { Database, Transaction } from "../db/client.ts";
import { webhookDelivery, webhookEndpoint } from "../db/schema/index.ts";
import { uuidv7 } from "../db/uuid.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	resolveOutboundTarget,
	type Resolver,
	OutboundTargetError,
	type OutboundProblem,
} from "../http/outbound-target.ts";
import { knownEventTypes } from "./events.ts";
import {
	redeliverIn,
	secretKeyOf,
	type WebhookBody,
	type WebhookDeps,
} from "./deliver.ts";
import { sealWebhookSecret } from "./secret.ts";
import { generateWebhookSecret } from "./sign.ts";
import type { WebhookDeliveryState } from "./states.ts";

/** Refusals of the endpoint forms, with codes the UI shows. */
export type EndpointProblem =
	"no-events" | "unknown-event" | "not-found" | OutboundProblem;

export class WebhookEndpointError extends Error {
	constructor(readonly problem: EndpointProblem) {
		super(`The webhook endpoint is refused: ${problem}`);
		this.name = "WebhookEndpointError";
	}
}

export type EndpointInput = {
	url: string;
	events: string[];
	enabled: boolean;
};

/** What the endpoint services need beyond the database. */
export type EndpointDeps = {
	database: Database;
	settingsKey: Uint8Array;
	policy: OutboundPolicy;
	clock: () => Temporal.Instant;
	resolve?: Resolver;
	/** The administrator who makes the change, and the request it came in. */
	userId: string;
	request: AuditRequest;
};

/** An endpoint as the admin list shows it: never its secret. */
export type EndpointSummary = {
	id: string;
	url: string;
	events: string[];
	enabled: boolean;
	createdAt: Temporal.Instant;
	deadCount: number;
	pendingCount: number;
};

/** One delivery as the admin's log shows it (the payload is not listed). */
export type DeliverySummary = {
	id: string;
	type: string;
	eventId: string;
	state: WebhookDeliveryState;
	attempts: number;
	lastStatus: number | null;
	responseSnippet: string | null;
	lastError: string | null;
	createdAt: Temporal.Instant;
	deliveredAt: Temporal.Instant | null;
};

/** The events of an endpoint: unique, sorted, non-empty, and all known. */
export function validEvents(events: readonly string[]): string[] {
	const unique = [...new Set(events)].sort();
	if (unique.length === 0) throw new WebhookEndpointError("no-events");
	const known = new Set(knownEventTypes());
	for (const event of unique) {
		if (!known.has(event)) throw new WebhookEndpointError("unknown-event");
	}
	return unique;
}

/** Checks a URL as a target now, so the form can refuse it; delivery checks it again. */
async function checkTarget(url: string, deps: EndpointDeps) {
	try {
		return await resolveOutboundTarget(url, {
			policy: deps.policy,
			...(deps.resolve ? { resolve: deps.resolve } : {}),
		});
	} catch (error) {
		// The target check refuses only with a OutboundTargetError, so its problem is the form's message.
		throw new WebhookEndpointError((error as OutboundTargetError).problem);
	}
}

function hostOf(url: string): string {
	return new URL(url).host;
}

/** Creates an endpoint. Returns its id and its secret, which is shown only now. */
export async function createEndpoint(
	deps: EndpointDeps,
	input: EndpointInput,
): Promise<{ id: string; secret: string }> {
	const events = validEvents(input.events);
	const target = await checkTarget(input.url, deps);
	const id = uuidv7();
	const secret = generateWebhookSecret();
	await deps.database.transaction(async (tx: Transaction) => {
		await tx.insert(webhookEndpoint).values({
			id,
			url: target.url.toString(),
			secretSealed: sealWebhookSecret(
				secretKeyOf(deps.settingsKey),
				id,
				secret,
			),
			events,
			enabled: input.enabled,
		});
		await auditWebhookChanged(
			tx,
			{
				action: "core:webhook.created",
				endpointId: id,
				host: target.url.host,
				events,
				enabled: input.enabled,
				userId: deps.userId,
				request: deps.request,
			},
			deps.clock,
		);
	});
	return { id, secret };
}

/** Changes an endpoint's URL, events and switch. A changed URL is checked again. */
export async function updateEndpoint(
	deps: EndpointDeps,
	id: string,
	input: EndpointInput,
): Promise<void> {
	const events = validEvents(input.events);
	const target = await checkTarget(input.url, deps);
	await deps.database.transaction(async (tx: Transaction) => {
		const rows = await tx
			.update(webhookEndpoint)
			.set({
				url: target.url.toString(),
				events,
				enabled: input.enabled,
				updatedAt: deps.clock(),
			})
			.where(eq(webhookEndpoint.id, id))
			.returning({ id: webhookEndpoint.id });
		if (rows.length === 0) throw new WebhookEndpointError("not-found");
		await auditWebhookChanged(
			tx,
			{
				action: "core:webhook.updated",
				endpointId: id,
				host: target.url.host,
				events,
				enabled: input.enabled,
				userId: deps.userId,
				request: deps.request,
			},
			deps.clock,
		);
	});
}

/** Replaces an endpoint's secret. Returns the new secret, which is shown only now. */
export async function rotateSecret(
	deps: EndpointDeps,
	id: string,
): Promise<string> {
	const secret = generateWebhookSecret();
	await deps.database.transaction(async (tx: Transaction) => {
		const rows = await tx
			.update(webhookEndpoint)
			.set({
				secretSealed: sealWebhookSecret(
					secretKeyOf(deps.settingsKey),
					id,
					secret,
				),
				updatedAt: deps.clock(),
			})
			.where(eq(webhookEndpoint.id, id))
			.returning({
				url: webhookEndpoint.url,
				events: webhookEndpoint.events,
				enabled: webhookEndpoint.enabled,
			});
		const row = rows[0];
		if (!row) throw new WebhookEndpointError("not-found");
		await auditWebhookChanged(
			tx,
			{
				action: "core:webhook.secret-rotated",
				endpointId: id,
				host: hostOf(row.url),
				events: row.events,
				enabled: row.enabled,
				userId: deps.userId,
				request: deps.request,
			},
			deps.clock,
		);
	});
	return secret;
}

/** Deletes an endpoint and its delivery log. */
export async function deleteEndpoint(
	deps: EndpointDeps,
	id: string,
): Promise<void> {
	await deps.database.transaction(async (tx: Transaction) => {
		const rows = await tx
			.delete(webhookEndpoint)
			.where(eq(webhookEndpoint.id, id))
			.returning({
				url: webhookEndpoint.url,
				events: webhookEndpoint.events,
				enabled: webhookEndpoint.enabled,
			});
		const row = rows[0];
		if (!row) throw new WebhookEndpointError("not-found");
		await auditWebhookChanged(
			tx,
			{
				action: "core:webhook.deleted",
				endpointId: id,
				host: hostOf(row.url),
				events: row.events,
				enabled: row.enabled,
				userId: deps.userId,
				request: deps.request,
			},
			deps.clock,
		);
	});
}

/** Every endpoint, newest first, with how many of its deliveries are dead and pending. */
export async function listEndpoints(
	database: Database,
): Promise<EndpointSummary[]> {
	const endpoints = await database.query.webhookEndpoint.findMany({
		orderBy: { createdAt: "desc" },
	});
	const counts = await database
		.select({
			endpointId: webhookDelivery.endpointId,
			state: webhookDelivery.state,
			total: count(),
		})
		.from(webhookDelivery)
		.groupBy(webhookDelivery.endpointId, webhookDelivery.state);
	return endpoints.map((endpoint) => {
		const of = (state: WebhookDeliveryState) =>
			counts.find(
				(row) => row.endpointId === endpoint.id && row.state === state,
			)?.total ?? 0;
		return {
			id: endpoint.id,
			url: endpoint.url,
			events: endpoint.events,
			enabled: endpoint.enabled,
			createdAt: endpoint.createdAt,
			deadCount: Number(of("dead")),
			pendingCount: Number(of("pending")),
		};
	});
}

/** The newest deliveries of an endpoint. */
export async function listDeliveries(
	database: Database,
	endpointId: string,
	limit = 50,
): Promise<DeliverySummary[]> {
	const rows = await database.query.webhookDelivery.findMany({
		where: { endpointId },
		orderBy: { createdAt: "desc" },
		limit,
	});
	return rows.map((row) => ({
		id: row.id,
		type: (row.payload as WebhookBody).type,
		eventId: row.eventId,
		state: row.state,
		attempts: row.attempts,
		lastStatus: row.lastStatus,
		responseSnippet: row.responseSnippet,
		lastError: row.lastError,
		createdAt: row.createdAt,
		deliveredAt: row.deliveredAt,
	}));
}

/** Queues a delivery of an endpoint again, with an audit entry. Returns false when not redelivered. */
export async function redeliver(
	deps: EndpointDeps & Pick<WebhookDeps, "jobs">,
	endpointId: string,
	deliveryId: string,
): Promise<boolean> {
	return deps.database.transaction(async (tx: Transaction) => {
		const queued = await redeliverIn(tx, deps, deliveryId, endpointId);
		if (!queued) return false;
		const [endpoint] = await tx
			.select({
				url: webhookEndpoint.url,
				events: webhookEndpoint.events,
				enabled: webhookEndpoint.enabled,
			})
			.from(webhookEndpoint)
			.where(eq(webhookEndpoint.id, endpointId));
		await auditWebhookChanged(
			tx,
			{
				action: "core:webhook.redelivered",
				endpointId,
				host: hostOf(endpoint!.url),
				events: endpoint!.events,
				enabled: endpoint!.enabled,
				userId: deps.userId,
				request: deps.request,
			},
			deps.clock,
		);
		return true;
	});
}
