import { Writable } from "node:stream";
import type { Logger as SdkLogger } from "@tingbok/plugin-sdk/log";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { Secret } from "./config/secret.ts";
import { createLogger, type Logger, processStreams } from "./log.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.resetModules();
});

function capture() {
	const lines: string[] = [];
	const stream = (name: string) =>
		new Writable({
			write(chunk, _encoding, done) {
				lines.push(`${name} ${String(chunk)}`);
				done();
			},
		});
	return { lines, streams: { stdout: stream("out"), stderr: stream("err") } };
}

describe("createLogger", () => {
	it("writes one JSON line per entry, with secrets redacted and errors on stderr", () => {
		const { lines, streams } = capture();
		const logger = createLogger(streams);
		logger.info({ password: new Secret("hunter2") }, "hello");
		logger.error("broken");
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatch(
			/^out \{"level":"info","time":"[^"]+Z",.*"password":"\[redacted\]","msg":"hello"\}\n$/,
		);
		expect(lines[0]).not.toContain("hunter2");
		expect(lines[1]).toMatch(/^err \{"level":"error",.*"msg":"broken"\}\n$/);
	});

	it("starts at info and follows a changed level", () => {
		const { lines, streams } = capture();
		const logger = createLogger(streams);
		logger.debug("hidden");
		logger.level = "debug";
		logger.debug("shown");
		logger.level = "error";
		logger.warn("hidden");
		logger.fatal("dead");
		expect(lines.map((line) => line.slice(0, 3))).toEqual(["out", "err"]);
		expect(lines[0]).toContain('"msg":"shown"');
		expect(lines[1]).toContain('"level":"fatal"');
	});

	it("writes to the process streams by default", async () => {
		const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const { logger } = await import("./log.ts");
		logger.warn("careful");
		logger.fatal("dead");
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining('"msg":"careful"'),
		);
		expect(err).toHaveBeenCalledWith(expect.stringContaining('"msg":"dead"'));
	});
});

describe("the SDK's Logger", () => {
	it("is satisfied by the pino logger, so plugins get it without an adapter", () => {
		expectTypeOf<Logger>().toExtend<SdkLogger>();
		const { lines, streams } = capture();
		const plugin: SdkLogger = createLogger(streams).child({
			plugin: "builtin:example",
		});
		plugin.info({ meetingId: "m1" }, "hello");
		plugin.warn(new Error("careful"));
		expect(lines[0]).toContain('"plugin":"builtin:example","meetingId":"m1"');
		expect(lines[1]).toContain('"message":"careful"');
	});
});

describe("processStreams", () => {
	it("passes the process streams through pino-pretty when given", () => {
		const prettify = vi.fn(({ destination }) => destination);
		expect(processStreams(prettify)).toEqual({
			stdout: process.stdout,
			stderr: process.stderr,
		});
		expect(prettify).toHaveBeenCalledTimes(2);
	});

	it("prints readable lines under the dev server", async () => {
		vi.stubEnv("MODE", "development");
		const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const { logger } = await import("./log.ts");
		logger.info({ timezone: "Europe/Berlin" }, "pretty");
		await vi.waitFor(() =>
			expect(out).toHaveBeenCalledWith(expect.stringMatching(/INFO.*pretty/)),
		);
	});
});
