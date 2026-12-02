/**
 * Structured logging with pino: one JSON object per line on stdout, error and fatal on stderr,
 * with the level as a label and the time as an ISO instant. Values are serialised through
 * `toJSON`, so `Secret`s appear as `[redacted]`.
 * Under the Vite dev server, pino-pretty prints readable lines instead; builds never contain it.
 * The level is `info` until the configuration is resolved, which then sets `LOG_LEVEL`.
 */
import pino, { type DestinationStream, type Logger } from "pino";
import { Temporal } from "#lib/time/temporal.ts";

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

export function createLogger(streams: LogStreams = processStreams()): Logger {
	return pino(
		{
			level: "info",
			timestamp: () => `,"time":"${Temporal.Now.instant().toString()}"`,
			formatters: { level: (label) => ({ level: label }) },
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
