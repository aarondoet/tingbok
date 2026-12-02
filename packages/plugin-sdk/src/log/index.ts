/**
 * The logger interface the SDK hands to plugins (`ctx.logger`). It is the part of pino's API that
 * plugins use, so the host passes its pino logger (a child per plugin) without an adapter, and
 * the SDK itself does not depend on pino. Fields come first, then the message:
 *
 * ```ts
 * ctx.logger.info({ protocolId }, "Protocol published");
 * ctx.logger.error(error, "Sending the reminder failed");
 * ```
 */

/** Structured fields of an entry, or an error (logged with its type, message and stack). */
export type LogFields = Record<string, unknown> | Error;

export interface LogFn {
	(message: string): void;
	(fields: LogFields, message?: string): void;
}

export interface Logger {
	fatal: LogFn;
	error: LogFn;
	warn: LogFn;
	info: LogFn;
	debug: LogFn;
	trace: LogFn;
	/** A logger that adds `bindings` to every entry. */
	child(bindings: Record<string, unknown>): Logger;
}
