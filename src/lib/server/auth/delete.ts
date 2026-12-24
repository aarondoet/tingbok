/*
 * Deleting an account that is no longer used (ADR 0074): the row with its sessions, tokens, groups and
 * settings, its audit entry and the `user.deleted` event, in the caller's transaction. Content the account
 * wrote stays; its references to the account become empty (the foreign keys set them to null).
 */
import { and, eq } from "drizzle-orm";
import { dateFromInstant } from "#lib/time/interop.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { auditUserDeleted } from "../audit/core.ts";
import type { AuditActor } from "../audit/log.ts";
import type { Transaction } from "../db/client.ts";
import { pluginSetting, user } from "../db/schema/index.ts";
import type { UserEvents } from "./events.ts";

export type DeleteUserDeps = {
	events: Pick<UserEvents, "userDeleted">;
	clock: () => Temporal.Instant;
};

/** Deletes an account; false when there is none, or when it still has a session that is valid. */
export async function deleteUnusedUser(
	tx: Transaction,
	userId: string,
	actor: AuditActor,
	{ events, clock }: DeleteUserDeps,
): Promise<boolean> {
	// The lock holds back a sign-in: its session row needs a share lock on the account.
	const [row] = await tx
		.select({ id: user.id })
		.from(user)
		.where(eq(user.id, userId))
		.for("update");
	if (row === undefined) return false;
	const live = await tx.query.session.findFirst({
		columns: { id: true },
		where: { userId, expiresAt: { gt: dateFromInstant(clock()) } },
	});
	if (live !== undefined) return false;
	await tx
		.delete(pluginSetting)
		.where(
			and(eq(pluginSetting.scope, "user"), eq(pluginSetting.scopeId, userId)),
		);
	await tx.delete(user).where(eq(user.id, userId));
	await auditUserDeleted(tx, { userId, actor }, clock);
	await events.userDeleted(tx, { userId });
	return true;
}
