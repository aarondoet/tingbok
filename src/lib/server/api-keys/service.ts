/*
 * API keys: creating, listing and revoking them (admins, `core:token.manage`), and verifying the
 * secret of a request. A key belongs to no user. Every write and every use is audited in the same
 * transaction as the change it describes, so no key is created or used unrecorded.
 */
import { and, eq, isNull } from "drizzle-orm";
import { Temporal } from "#lib/time/temporal.ts";
import {
	auditApiKeyCreated,
	auditApiKeyRevoked,
	auditApiKeyUsed,
} from "../audit/core.ts";
import type { AuditRequest } from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import { apiKey } from "../db/schema/index.ts";
import { consumeRateLimit } from "../ratelimit/limiter.ts";
import type { PermissionRegistry } from "@tingbok/plugin-sdk/runtime";
import type { Actor, PermissionId } from "../permissions/types.ts";
import {
	generateSecret,
	hashSecret,
	isExpired,
	NOT_FOR_KEYS,
	startOf,
} from "./keys.ts";

export type ApiKeyStatus = "active" | "expired" | "revoked";

/** The requests one key may make per minute, on every instance together (decided by the owner). */
export const KEY_REQUESTS_PER_MINUTE = 120;
const KEY_WINDOW_SECONDS = 60;

/** The outcome of presenting a secret: accepted with its actor, refused, or over the key's budget. */
export type KeyCheck =
	| { kind: "accepted"; actor: Actor }
	| { kind: "refused" }
	| { kind: "limited"; retryAfterSeconds: number };

/** One key as the admin list shows it (never the secret). */
export type ApiKeySummary = {
	id: string;
	name: string;
	/** The first characters of the secret. */
	start: string;
	scopes: string[];
	createdAt: Temporal.Instant;
	expiresAt: Temporal.Instant | null;
	revokedAt: Temporal.Instant | null;
	lastUsedAt: Temporal.Instant | null;
	status: ApiKeyStatus;
};

type Clock = () => Temporal.Instant;
const realClock: Clock = () => Temporal.Now.instant();

/** A key's status at `now`: revoked wins over expired. */
export function statusOf(
	key: {
		expiresAt: Temporal.Instant | null;
		revokedAt: Temporal.Instant | null;
	},
	now: Temporal.Instant,
): ApiKeyStatus {
	if (key.revokedAt !== null) return "revoked";
	return isExpired(key.expiresAt, now) ? "expired" : "active";
}

/**
 * Creates a key holding `scopes` and returns its secret, which is shown once and never again. The
 * row and its audit entry (`core:token.created`) are written in the caller's transaction.
 */
export async function createApiKey(
	tx: Transaction,
	input: {
		name: string;
		scopes: string[];
		expiresAt: Temporal.Instant | null;
		userId: string;
		request: AuditRequest;
	},
	clock: Clock = realClock,
): Promise<{ id: string; secret: string }> {
	const secret = generateSecret();
	const [row] = await tx
		.insert(apiKey)
		.values({
			name: input.name,
			start: startOf(secret),
			keyHash: await hashSecret(secret),
			scopes: input.scopes,
			createdById: input.userId,
			expiresAt: input.expiresAt,
		})
		.returning({ id: apiKey.id });
	await auditApiKeyCreated(
		tx,
		{
			keyId: row!.id,
			name: input.name,
			scopes: input.scopes,
			expiresAt: input.expiresAt?.toString() ?? null,
			userId: input.userId,
			request: input.request,
		},
		clock,
	);
	return { id: row!.id, secret };
}

/** Every key, newest first, with its status at `now`. */
export async function listApiKeys(
	database: Database | Transaction,
	clock: Clock = realClock,
): Promise<ApiKeySummary[]> {
	const now = clock();
	const rows = await database.query.apiKey.findMany({
		orderBy: { createdAt: "desc" },
	});
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		start: row.start,
		scopes: [...row.scopes].sort(),
		createdAt: row.createdAt,
		expiresAt: row.expiresAt,
		revokedAt: row.revokedAt,
		lastUsedAt: row.lastUsedAt,
		status: statusOf(row, now),
	}));
}

/**
 * Revokes a key, once: returns false when it was already revoked (or does not exist), and then
 * writes nothing. The revocation and its audit entry (`core:token.revoked`) share the transaction.
 */
export async function revokeApiKey(
	tx: Transaction,
	input: { keyId: string; userId: string; request: AuditRequest },
	clock: Clock = realClock,
): Promise<boolean> {
	const revoked = await tx
		.update(apiKey)
		.set({ revokedAt: clock() })
		.where(and(eq(apiKey.id, input.keyId), isNull(apiKey.revokedAt)))
		.returning({ id: apiKey.id });
	if (revoked.length === 0) return false;
	await auditApiKeyRevoked(
		tx,
		{ keyId: input.keyId, userId: input.userId, request: input.request },
		clock,
	);
	return true;
}

/**
 * Checks the secret of a request. A known, active key within its budget is accepted with its actor and
 * records its use (`lastUsedAt`, `core:token.used`) in one transaction; the revocation check is repeated
 * in that write, so a key revoked a moment ago is refused. Unknown, revoked and expired keys are refused,
 * and a key over its budget is answered with the seconds until its window ends.
 */
export async function verifyApiKey(
	database: Database,
	secret: string,
	request: AuditRequest,
	clock: Clock = realClock,
): Promise<KeyCheck> {
	const row = await database.query.apiKey.findFirst({
		where: { keyHash: await hashSecret(secret) },
	});
	if (!row) return { kind: "refused" };
	const now = clock();
	if (statusOf(row, now) !== "active") return { kind: "refused" };
	// Only a known, active key uses up its budget, so a guessed secret cannot exhaust a real key.
	// A refused request is not a use and is not audited.
	const decision = await consumeRateLimit(
		{
			key: `api-key:${row.id}`,
			limit: KEY_REQUESTS_PER_MINUTE,
			windowSeconds: KEY_WINDOW_SECONDS,
		},
		{ database, clock },
	);
	if (!decision.allowed)
		return { kind: "limited", retryAfterSeconds: decision.retryAfterSeconds };
	const used = await database.transaction(async (tx) => {
		const updated = await tx
			.update(apiKey)
			.set({ lastUsedAt: now })
			.where(and(eq(apiKey.id, row.id), isNull(apiKey.revokedAt)))
			.returning({ id: apiKey.id });
		if (updated.length === 0) return false;
		await auditApiKeyUsed(tx, { keyId: row.id, request }, clock);
		return true;
	});
	if (!used) return { kind: "refused" };
	return {
		kind: "accepted",
		actor: {
			kind: "token",
			id: row.id,
			scopes: new Set(row.scopes as PermissionId[]),
		},
	};
}

/** The permissions a key may hold, for the scope choices of the form: id and label, by id. */
export function scopeChoices(
	registry: PermissionRegistry,
): { id: string; label: string }[] {
	return registry
		.all()
		.filter((permission) => !NOT_FOR_KEYS.includes(permission.id))
		.map((permission) => ({ id: permission.id, label: permission.label() }))
		.sort((a, b) => (a.id < b.id ? -1 : 1));
}
