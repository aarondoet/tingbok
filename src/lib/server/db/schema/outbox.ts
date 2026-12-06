import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { OUTBOX_DELIVERY_STATES } from "../../outbox/states.ts";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";

/*
 * The transactional outbox (SPEC §3.6 A3, ADR 0030). A state change inserts its events here, in
 * the same transaction, so an event exists exactly when the change committed. The dispatcher job
 * then fans each event out to its handlers: one `outbox_delivery` row per event and handler, each
 * delivered by its own keyed job. `dispatched_at` is null until that fan-out is done.
 */
// raw-sql: check constraints and a partial index express the name format and the pending scan; Drizzle has no helper for them.
export const eventOutbox = pgTable(
	"event_outbox",
	{
		id: id(),
		/** `namespace:event`, e.g. `core:user.created`. */
		name: text("name").notNull(),
		payload: jsonb("payload").$type<unknown>().notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		/** When the dispatcher created the deliveries of this event; null while it waits. */
		dispatchedAt: instantTz("dispatched_at"),
	},
	(table) => [
		index("event_outbox_pending_idx")
			.on(table.id)
			.where(sql`${table.dispatchedAt} IS NULL`),
		index("event_outbox_dispatched_at_idx").on(table.dispatchedAt),
		check("event_outbox_name", sql`${table.name} ~ '^[^:\\s]+:\\S+$'`),
	],
);

/**
 * One handler's delivery of one event. `pending` rows wait for (or are retried by) their job;
 * `delivered` is final; `dead` rows failed after their last retry and wait for an administrator's
 * redelivery.
 */
// raw-sql: check constraints express the state machine, which Drizzle has no helper for.
export const outboxDelivery = pgTable(
	"outbox_delivery",
	{
		id: id(),
		eventId: uuid("event_id")
			.notNull()
			.references(() => eventOutbox.id, { onDelete: "cascade" }),
		/** The handler's name, `namespace:name`. */
		handler: text("handler").notNull(),
		state: text("state", { enum: OUTBOX_DELIVERY_STATES })
			.notNull()
			.default("pending"),
		/** Failed attempts so far. */
		attempts: integer("attempts").notNull().default(0),
		lastError: text("last_error"),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
		deliveredAt: instantTz("delivered_at"),
	},
	(table) => [
		unique("outbox_delivery_event_handler").on(table.eventId, table.handler),
		index("outbox_delivery_state_idx").on(table.state),
		check(
			"outbox_delivery_state",
			sql`${table.state} IN ('pending', 'delivered', 'dead')`,
		),
		check(
			"outbox_delivery_delivered_at",
			sql`(${table.state} = 'delivered') = (${table.deliveredAt} IS NOT NULL)`,
		),
	],
);
