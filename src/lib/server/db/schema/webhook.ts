import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgTable,
	boolean,
	text,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { WEBHOOK_DELIVERY_STATES } from "../../webhooks/states.ts";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";

/*
 * Webhook endpoints (§10.7): the URL, the events they subscribe to, and
 * the HMAC secret, sealed with AES-256-GCM under `SETTINGS_ENCRYPTION_KEY` and bound to the endpoint's
 * id. The secret is write-only: it is shown once, at creation or rotation.
 */
// raw-sql: the check constraint keeps at least one subscribed event, which Drizzle has no helper for.
export const webhookEndpoint = pgTable(
	"webhook_endpoint",
	{
		id: id(),
		/** The receiver's HTTPS URL. */
		url: text("url").notNull(),
		/** The HMAC secret, sealed (`v1:<iv>:<tag>:<ciphertext>`). */
		secretSealed: text("secret_sealed").notNull(),
		/** The event names this endpoint receives (`core:…` or `<plugin>/<event>` names). */
		events: text("events").array().notNull(),
		enabled: boolean("enabled").notNull().default(true),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		check(
			"webhook_endpoint_events_not_empty",
			sql`cardinality(${table.events}) > 0`,
		),
	],
);

/*
 * One delivery per endpoint and event (the unique key makes the fan-out idempotent). The event id is a
 * plain value, not a foreign key: the outbox removes old events, and the log keeps its payloads for 90
 * days so an administrator can redeliver.
 */
// raw-sql: check constraints express the state machine and the delivered-at invariant, which Drizzle has no helper for.
export const webhookDelivery = pgTable(
	"webhook_delivery",
	{
		id: id(),
		endpointId: uuid("endpoint_id")
			.notNull()
			.references(() => webhookEndpoint.id, { onDelete: "cascade" }),
		/** The outbox event id: sent as `X-Event-Id`, and the same for every endpoint. */
		eventId: uuid("event_id").notNull(),
		/** The outbox event name the delivery came from. */
		eventName: text("event_name").notNull(),
		/** The body sent to the receiver: metadata and links only (§10.7). */
		payload: jsonb("payload").$type<unknown>().notNull(),
		state: text("state", { enum: WEBHOOK_DELIVERY_STATES })
			.notNull()
			.default("pending"),
		/** Failed attempts so far. */
		attempts: integer("attempts").notNull().default(0),
		/** The HTTP status of the last attempt, when the receiver answered. */
		lastStatus: integer("last_status"),
		/** The start of the receiver's answer to the last attempt (never the secret). */
		responseSnippet: text("response_snippet"),
		lastError: text("last_error"),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
		deliveredAt: instantTz("delivered_at"),
	},
	(table) => [
		unique("webhook_delivery_endpoint_event").on(
			table.endpointId,
			table.eventId,
		),
		index("webhook_delivery_state_idx").on(table.state),
		index("webhook_delivery_created_at_idx").on(table.createdAt),
		check(
			"webhook_delivery_state",
			sql`${table.state} IN ('pending', 'delivered', 'dead', 'vetoed')`,
		),
		check(
			"webhook_delivery_delivered_at",
			sql`(${table.state} = 'delivered') = (${table.deliveredAt} IS NOT NULL)`,
		),
	],
);
