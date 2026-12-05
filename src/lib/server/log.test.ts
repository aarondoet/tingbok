import { Writable } from "node:stream";
import type { Logger as SdkLogger } from "@tingbok/plugin-sdk/log";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { Secret } from "./config/secret.ts";
import {
	createLogger,
	type Logger,
	logContext,
	processStreams,
	setLogInstance,
} from "./log.ts";
import { runInRequest } from "./request-context.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.resetModules();
	setLogInstance(undefined);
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

describe("log context", () => {
	it("names the instance on every line and the request inside a request", () => {
		const { lines, streams } = capture();
		const logger = createLogger(streams);
		logger.info("before");
		setLogInstance("node-a");
		logger.info("named");
		runInRequest({ requestId: "req-1" }, () => logger.info("inside"));
		logger.info("after");
		expect(lines[0]).not.toContain("instance");
		expect(lines[1]).toContain('"instance":"node-a"');
		expect(lines[1]).not.toContain("requestId");
		expect(lines[2]).toContain('"instance":"node-a","requestId":"req-1"');
		expect(lines[3]).not.toContain("requestId");
		expect(logContext()).toEqual({ instance: "node-a" });
	});

	it("redacts credentials, at any of the first levels and under any key that holds them", () => {
		const { lines, streams } = capture();
		createLogger(streams).info(
			{
				req: {
					headers: {
						authorization: "bearer-value-1",
						cookie: "cookie-value-2",
					},
				},
				user: { refreshToken: "refresh-value-3", idToken: "id-value-4" },
				deep: { a: { b: { clientSecret: "client-value-5" } } },
				token: "token-value-6",
				headers: { "set-cookie": "set-value-7" },
				note: "visible",
			},
			"request",
		);
		const line = lines[0]!;
		expect(line).toContain('"note":"visible"');
		expect(line).toContain('"token":"[redacted]"');
		for (const value of [
			"bearer-value-1",
			"cookie-value-2",
			"refresh-value-3",
			"id-value-4",
			"client-value-5",
			"token-value-6",
			"set-value-7",
		]) {
			expect(line).not.toContain(value);
		}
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
