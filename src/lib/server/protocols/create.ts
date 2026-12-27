/*
 * Creating a protocol (P6-4): the protocol row, its slug, its starting text and its audit entry, in
 * the caller's transaction. The remote function opens the transaction and checks the permission.
 *
 * A planned protocol a plugin creates (`createPlanned`, P8-8) takes the same path with its own starting
 * text: a date and time, the front-matter keys the plugin claims and the meeting's agenda items. It carries
 * an origin key, so a repeated request returns the protocol the first one created.
 */
import { sql } from "drizzle-orm";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { auditProtocolCreated } from "../audit/core.ts";
import { emit } from "../outbox/index.ts";

import type { Transaction } from "../db/client.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import { seedDocument } from "../collab/store.ts";
import {
	freeSlug,
	plannedMarkdown,
	slugBase,
	startingMarkdown,
} from "#lib/protocols/new.ts";
import { raise } from "../errors.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";

/** What the form asks for: the meeting type, the date, and whether the meeting starts now. */
export type CreateProtocolInput = {
	typeId: string;
	date: Temporal.PlainDate;
	startNow: boolean;
};

/** A planned protocol a plugin asks for: what it is for, its date and time, and the text it brings. */
export type CreatePlannedInput = {
	typeId: string;
	/** Stable per request: a second request with the same key returns the protocol of the first. */
	originKey?: string;
	date: Temporal.PlainDate | Temporal.PlainDateTime;
	/** Front-matter keys the caller sets. */
	frontMatter?: Readonly<Record<string, unknown>>;
	/** Titles of the meeting's agenda items, placed between the type's agenda before and after. */
	agenda?: readonly string[];
	/** The whole text below the front matter, in place of the type's agenda. */
	markdown?: string;
};

/** Who creates the protocol, and from where. */
export type CreateChange = {
	hooks: CoreHooks;
	actor: AuditActor;
	request?: AuditRequest;
};

export type CreatedProtocol = {
	id: string;
	slug: string;
	status: "planned" | "in-progress";
};

/** The result of a planned creation: the protocol, and whether this call created it. */
export type CreatedPlanned = { protocolId: string; created: boolean };

/** The meeting type's row, as the creation reads it. */
type TypeRow = typeof meetingType.$inferSelect;

async function typeOf(tx: Transaction, typeId: string): Promise<TypeRow> {
	const type = await tx.query.meetingType.findFirst({ where: { id: typeId } });
	if (!type) raise("meeting-type-not-found");
	return type;
}

/**
 * Creates a protocol of a type: `planned`, or `in-progress` when the meeting starts now. The slug is
 * `<short name>-<date>`, with a collision number when that slug is taken. A transaction-scoped
 * advisory lock on the base serialises concurrent creations for the same date, so each gets a distinct
 * slug (the unique constraint is the backstop). An unknown type is refused with `meeting-type-not-found`
 * before anything is written. `protocol.create` runs before the writes (a handler may veto, or change the
 * date) and, with the new protocol's id, as an `after` event in the same transaction.
 */
export async function createProtocol(
	tx: Transaction,
	input: CreateProtocolInput,
	change: CreateChange,
): Promise<CreatedProtocol> {
	const type = await typeOf(tx, input.typeId);
	const patched = await runBefore(change.hooks, "protocol.create", {
		typeId: type.id,
		date: input.date,
	});
	const date =
		patched.date instanceof Temporal.PlainDate ? patched.date : input.date;
	const status = input.startNow ? "in-progress" : "planned";
	const id = await insertProtocol(tx, type, {
		date,
		status,
		originKey: null,
		markdown: startingMarkdown(date, {
			shortName: type.shortName,
			defaultStartTime: type.defaultStartTime,
			defaultDuration: type.defaultDuration,
			agendaStart: type.agendaStart,
			agendaEnd: type.agendaEnd,
		}),
		change,
	});
	return { id: id.id, slug: id.slug, status };
}

/**
 * Creates a planned protocol for a plugin, or returns the protocol an earlier request with the same origin
 * key created (`created: false`); without a key it always creates one. The origin key is taken under a transaction-scoped advisory lock, and it
 * is unique in the table, so two instances cannot both create one. Nothing is written for a known origin.
 */
export async function createPlanned(
	tx: Transaction,
	input: CreatePlannedInput,
	change: CreateChange,
): Promise<CreatedPlanned> {
	const { originKey } = input;
	if (originKey !== undefined) {
		// raw-sql: a transaction-scoped advisory lock on the origin key; Drizzle has no helper for pg_advisory_xact_lock.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`protocol-origin:${originKey}`}, 0))`,
		);
		const known = await tx.query.protocol.findFirst({
			columns: { id: true },
			where: { originKey },
		});
		if (known) return { protocolId: known.id, created: false };
	}
	const type = await typeOf(tx, input.typeId);
	const patched = await runBefore(change.hooks, "protocol.create", {
		typeId: type.id,
		date: input.date,
	});
	const date =
		patched.date instanceof Temporal.PlainDate ||
		patched.date instanceof Temporal.PlainDateTime
			? patched.date
			: input.date;
	const { id } = await insertProtocol(tx, type, {
		date,
		status: "planned",
		originKey: originKey ?? null,
		markdown: plannedMarkdown(
			{
				agendaStart: type.agendaStart,
				agendaEnd: type.agendaEnd,
			},
			{
				date,
				frontMatter: input.frontMatter ?? {},
				agenda: input.agenda ?? [],
				...(input.markdown === undefined ? {} : { markdown: input.markdown }),
			},
		),
		change,
	});
	return { protocolId: id, created: true };
}

/** The shared insert: the row, its slug, its starting text, the audit entry and the creation events. */
async function insertProtocol(
	tx: Transaction,
	type: TypeRow,
	row: {
		date: Temporal.PlainDate | Temporal.PlainDateTime;
		status: "planned" | "in-progress";
		originKey: string | null;
		markdown: string;
		change: CreateChange;
	},
): Promise<{ id: string; slug: string }> {
	const { change, date } = row;
	const day = date instanceof Temporal.PlainDate ? date : date.toPlainDate();
	const base = slugBase(type.shortName, day);
	// raw-sql: a transaction-scoped advisory lock on the slug base; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`protocol-slug:${base}`}, 0))`,
	);
	const similar = await tx.query.protocol.findMany({
		columns: { slug: true },
		where: { slug: { like: `${base}%` } },
	});
	const slug = freeSlug(base, new Set(similar.map((item) => item.slug)));
	const [created] = await tx
		.insert(protocol)
		.values({
			slug,
			typeId: type.id,
			status: row.status,
			originKey: row.originKey,
			createdBy: change.actor.kind === "user" ? change.actor.id : null,
		})
		.returning({ id: protocol.id });
	// An insert with RETURNING always returns its row.
	const id = created!.id;
	await seedDocument(tx, id, row.markdown);
	await auditProtocolCreated(tx, {
		actor: change.actor,
		protocolId: id,
		after: {
			typeId: type.id,
			slug,
			status: row.status,
			date: date.toString(),
		},
		request: change.request,
	});
	await emit(tx, {
		name: "core:protocol.created",
		payload: {
			protocolId: id,
			slug,
			typeId: type.id,
			typeName: type.name,
			// The webhook contract carries the day only; a planned time stays in the protocol and the audit entry.
			date: day.toString(),
		},
	});
	await change.hooks.run(
		"protocol.create",
		{ protocolId: id, typeId: type.id, date },
		{ tx },
	);
	return { id, slug };
}
