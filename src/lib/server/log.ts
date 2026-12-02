/**
 * Minimal structured logging: one JSON object per line on stdout (errors on stderr).
 * Values are serialised with JSON.stringify, so `Secret`s appear as `[redacted]`.
 */
import { Temporal } from "#lib/time/temporal.ts";

export type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

export type LogSink = {
	stdout: (line: string) => void;
	stderr: (line: string) => void;
};

const processSink: LogSink = {
	stdout: (line) => process.stdout.write(line),
	stderr: (line) => process.stderr.write(line),
};

export function log(
	level: LogLevel,
	msg: string,
	fields: Record<string, unknown> = {},
	sink: LogSink = processSink,
): void {
	const line = `${JSON.stringify({ level, time: Temporal.Now.instant().toString(), msg, ...fields })}\n`;
	if (level === "error" || level === "fatal") sink.stderr(line);
	else sink.stdout(line);
}
