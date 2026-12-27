/**
 * Appending to the audit log (ADR 0024). An entry is written with the transaction that
 * makes the change it describes, so both commit or neither does. The database links it into the
 * hash chain (`audit_log_append` trigger); this module only says what happened.
 */
import { isIP } from "node:net";
import type { RequestEvent } from "@sveltejs/kit";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import { auditLog } from "../db/schema/audit.ts";
import { redact } from "./redact.ts";

/** Who acted: a user, an API token or a plugin by id; the system or an anonymous visitor. */
export type AuditActor =
	/** `plugin` names the plugin that acted for the user or the key; the entry's metadata carries it. */
	| { kind: "user" | "token" | "plugin"; id: string; plugin?: string }
	| { kind: "system" | "anonymous"; id?: string };

/** Where a request came from. */
export type AuditRequest = {
	ip?: string;
	userAgent?: string;
	requestId?: string;
};

export type AuditEntry = {
	/** `namespace:verb`, e.g. `core:auth.logout`. */
	action: string;
	actor: AuditActor;
	target?: { kind: string; id: string };
	/** Details; confidential fields are redacted before writing (`redact`). */
	metadata?: Record<string, unknown>;
	request?: AuditRequest;
};

/** A transaction, or the pool for an entry that describes no other write (a failed sign-in). */
export type AuditWriter = Database | Transaction;

/** The appended entry's identity and place in the chain. */
export type Appended = { id: string; seq: number; hash: string };

/**
 * Appends `entry` in `writer`'s transaction. The append waits for the audit lock, which it holds
 * until that transaction ends: keep audited transactions short.
 */
export async function appendAudit(
	writer: AuditWriter,
	entry: AuditEntry,
	clock: () => Temporal.Instant = () => Temporal.Now.instant(),
): Promise<Appended> {
	const { actor, request = {} } = entry;
	const metadata =
		"plugin" in actor && actor.plugin !== undefined
			? { ...entry.metadata, plugin: actor.plugin }
			: (entry.metadata ?? {});
	const [row] = await writer
		.insert(auditLog)
		.values({
			at: clock(),
			actorKind: actor.kind,
			actorId: actor.id ?? null,
			action: entry.action,
			targetKind: entry.target?.kind ?? null,
			targetId: entry.target?.id ?? null,
			metadata: redact(metadata) as Record<string, unknown>,
			ip: request.ip !== undefined && isIP(request.ip) ? request.ip : null,
			userAgent: request.userAgent || null,
			requestId: request.requestId ?? null,
		})
		.returning({ id: auditLog.id, seq: auditLog.seq, hash: auditLog.hash });
	return row!;
}

/** The address and browser of a request, for its audit entries. */
export function auditRequestOf(
	event: Pick<RequestEvent, "request" | "getClientAddress">,
): AuditRequest {
	const userAgent = event.request.headers.get("user-agent");
	return {
		ip: event.getClientAddress(),
		...(userAgent ? { userAgent } : {}),
	};
}
