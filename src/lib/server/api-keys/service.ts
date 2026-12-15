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
 * The actor of a request that presents `secret`, or undefined when the key is unknown, revoked or
 * expired. A key that works records its use (`lastUsedAt`, `core:token.used`) in one transaction. The
 * revocation check is repeated in that write, so a key revoked a moment ago is refused.
 */
export async function verifyApiKey(
	database: Database,
	secret: string,
	request: AuditRequest,
	clock: Clock = realClock,
): Promise<Actor | undefined> {
	const row = await database.query.apiKey.findFirst({
		where: { keyHash: await hashSecret(secret) },
	});
	if (!row) return undefined;
	const now = clock();
	if (statusOf(row, now) !== "active") return undefined;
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
	if (!used) return undefined;
	return {
		kind: "token",
		id: row.id,
		scopes: new Set(row.scopes as PermissionId[]),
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
