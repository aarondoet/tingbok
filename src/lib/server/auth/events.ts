import { HookAbort, type Hooks } from "@tingbok/plugin-sdk";
import { type Logger, logger } from "../log.ts";
import type { Transaction } from "../db/client.ts";

/**
 * The payload of the `auth.login` hook: a successful sign-in, which created `sessionId` for
 * `userId`.
 */
export type AuthLoginPayload = {
	userId: string;
	sessionId: string;
};

/** Receives every successful sign-in, once. */
export type LoginListener = (payload: AuthLoginPayload) => void | Promise<void>;

/**
 * Logs the `auth.login` hook. The event itself is recorded by a database trigger on the session's
 * insert (`outbox_session_login`, ADR 0033), in the same transaction as the session.
 */
export function emitLogin(
	payload: AuthLoginPayload,
	log: Pick<Logger, "info"> = logger,
): void {
	log.info({ hook: "auth.login", ...payload }, "User signed in");
}

/** Asks whether `userId` may sign in: the reason they may not, in `locale`, or `undefined`. */
export type LoginGate = (
	userId: string,
	locale: string,
) => Promise<string | undefined>;

/**
 * The `before` step of `auth.login`: the reason of the first plugin that refuses the sign-in. A plugin that
 * fails refuses nothing (the hook engine skips it), so it cannot keep everybody out.
 */
export function hookLoginGate(core: Pick<Hooks, "run">): LoginGate {
	return async (userId, locale) => {
		try {
			await core.run("auth.login", { userId });
			return undefined;
		} catch (caught) {
			if (!(caught instanceof HookAbort)) throw caught;
			return caught.reason({}, { locale });
		}
	};
}

/** The fields of a user that `user.updated` reports. */
export type UserField = "name" | "email" | "locale" | "username";

/** `user.created`: a user was provisioned, at their first sign-in. */
export type UserCreatedPayload = {
	userId: string;
	username?: string;
	name: string;
	email: string;
	locale: string;
};

/** `user.updated`: a sign-in changed these fields of the user. */
export type UserUpdatedPayload = { userId: string; changed: UserField[] };

/** `user.deleted`: the user was deleted. */
export type UserDeletedPayload = { userId: string };

/** `group.changed`: a user's group set changed (at a sign-in or a refresh). */
export type GroupChangedPayload = {
	userId: string;
	/** The new group set. */
	groups: string[];
	added: string[];
	removed: string[];
};

/**
 * The events about users and their groups. Each is emitted with the transaction that makes the
 * change, so that it is delivered exactly when that transaction commits. The outbox turns these
 * into events delivered after commit; until then they are only logged.
 */
export type UserEvents = {
	userCreated(
		tx: Transaction,
		payload: UserCreatedPayload,
	): void | Promise<void>;
	userUpdated(
		tx: Transaction,
		payload: UserUpdatedPayload,
	): void | Promise<void>;
	userDeleted(
		tx: Transaction,
		payload: UserDeletedPayload,
	): void | Promise<void>;
	groupChanged(
		tx: Transaction,
		payload: GroupChangedPayload,
	): void | Promise<void>;
};

/**
 * The user events as `after` hook points: each is recorded in the transaction that makes
 * the change, so it is delivered after commit exactly when the change committed.
 */
export function hookUserEvents(core: Hooks): UserEvents {
	return {
		userCreated: async (tx, payload) => {
			await core.run("user.created", payload, { tx });
		},
		userUpdated: async (tx, payload) => {
			await core.run("user.updated", payload, { tx });
		},
		userDeleted: async (tx, payload) => {
			await core.run("user.deleted", payload, { tx });
		},
		groupChanged: async (tx, payload) => {
			await core.run("group.changed", payload, { tx });
		},
	};
}
