import { type Logger, logger } from "../log.ts";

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
 * Emits the `auth.login` hook. The hooks engine connects it to the hook system and the outbox;
 * until then, a sign-in is only logged.
 */
export function emitLogin(
	payload: AuthLoginPayload,
	log: Pick<Logger, "info"> = logger,
): void {
	log.info({ hook: "auth.login", ...payload }, "User signed in");
}
