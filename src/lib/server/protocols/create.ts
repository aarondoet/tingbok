/*
 * Creating a protocol (P6-4): the protocol row, its slug, its starting text and its audit entry, in
 * the caller's transaction. The remote function opens the transaction and checks the permission.
 */
import { sql } from "drizzle-orm";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { auditProtocolCreated } from "../audit/core.ts";
import { emit } from "../outbox/index.ts";

import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { seedDocument } from "../collab/store.ts";
import { freeSlug, slugBase, startingMarkdown } from "#lib/protocols/new.ts";
import { raise } from "../errors.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";

/** What the form asks for: the meeting type, the date, and whether the meeting starts now. */
export type CreateProtocolInput = {
	typeId: string;
	date: Temporal.PlainDate;
	startNow: boolean;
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
	const type = await tx.query.meetingType.findFirst({
		where: { id: input.typeId },
	});
	if (!type) raise("meeting-type-not-found");
	const patched = await runBefore(change.hooks, "protocol.create", {
		typeId: type.id,
		date: input.date,
	});
	const date =
		patched.date instanceof Temporal.PlainDate ? patched.date : input.date;
	const base = slugBase(type.shortName, date);
	// raw-sql: a transaction-scoped advisory lock on the slug base; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`protocol-slug:${base}`}, 0))`,
	);
	const similar = await tx.query.protocol.findMany({
		columns: { slug: true },
		where: { slug: { like: `${base}%` } },
	});
	const slug = freeSlug(base, new Set(similar.map((row) => row.slug)));
	const status = input.startNow ? "in-progress" : "planned";
	const [row] = await tx
		.insert(protocol)
		.values({
			slug,
			typeId: type.id,
			status,
			createdBy: change.actor.kind === "user" ? change.actor.id : null,
		})
		.returning({ id: protocol.id });
	// An insert with RETURNING always returns its row.
	const id = row!.id;
	await seedDocument(
		tx,
		id,
		startingMarkdown(date, {
			shortName: type.shortName,
			defaultStartTime: type.defaultStartTime,
			defaultDuration: type.defaultDuration,
			agendaStart: type.agendaStart,
			agendaEnd: type.agendaEnd,
		}),
	);
	await auditProtocolCreated(tx, {
		actor: change.actor,
		protocolId: id,
		after: {
			typeId: type.id,
			slug,
			status,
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
			date: date.toString(),
		},
	});
	await change.hooks.run(
		"protocol.create",
		{ protocolId: id, typeId: type.id, date },
		{ tx },
	);
	return { id, slug, status };
}
