/**
 * Structured logging with pino: one JSON object per line on stdout, error and fatal on stderr,
 * with the level as a label and the time as an ISO instant. Values are serialised through
 * `toJSON`, so `Secret`s appear as `[redacted]`.
 * Under the Vite dev server, pino-pretty prints readable lines instead; builds never contain it.
 * The level is `info` until the configuration is resolved, which then sets `LOG_LEVEL`.
 */
import pino, { type DestinationStream, type Logger } from "pino";
import { Temporal } from "#lib/time/temporal.ts";
import { currentRequestId } from "./request-context.ts";

export type { Logger };

export type LogStreams = {
	stdout: DestinationStream;
	stderr: DestinationStream;
};

type Pretty = (options: {
	destination: DestinationStream;
}) => DestinationStream;

const pretty: Pretty | undefined =
	import.meta.env.MODE === "development"
		? (await import("pino-pretty")).default
		: undefined;

/** The process streams, through pino-pretty when one is given. */
export function processStreams(
	prettify: Pretty | undefined = pretty,
): LogStreams {
	if (!prettify) return { stdout: process.stdout, stderr: process.stderr };
	return {
		stdout: prettify({ destination: process.stdout }),
		stderr: prettify({ destination: process.stderr }),
	};
}

/** Keys whose values never reach a log line, at any of the first four levels of an object. */
const SENSITIVE_KEYS = [
	"authorization",
	"cookie",
	"set-cookie",
	"password",
	"secret",
	"token",
	"accessToken",
	"refreshToken",
	"idToken",
	"clientSecret",
];
const REDACT_PATHS = SENSITIVE_KEYS.flatMap((key) => [
	key,
	`*.${key}`,
	`*.*.${key}`,
	`*.*.*.${key}`,
]);

/** The name of this process, set once the configuration is resolved (`setLogInstance`). */
let instance: string | undefined;

/** Names this process in every log line from now on (`undefined` clears the name). */
export function setLogInstance(name: string | undefined): void {
	instance = name;
}

/** What every line carries: the instance name and, inside a request, its request ID. */
export function logContext(): { instance?: string; requestId?: string } {
	const requestId = currentRequestId();
	return {
		...(instance === undefined ? {} : { instance }),
		...(requestId === undefined ? {} : { requestId }),
	};
}

export function createLogger(streams: LogStreams = processStreams()): Logger {
	return pino(
		{
			level: "info",
			timestamp: () => `,"time":"${Temporal.Now.instant().toString()}"`,
			formatters: { level: (label) => ({ level: label }) },
			mixin: () => logContext(),
			redact: { paths: REDACT_PATHS, censor: "[redacted]" },
		},
		pino.multistream(
			[
				{ level: "trace", stream: streams.stdout },
				{ level: "error", stream: streams.stderr },
			],
			{ dedupe: true },
		),
	);
}

/** The server's root logger. Modules log through it or a `child()` of it. */
export const logger: Logger = createLogger();
