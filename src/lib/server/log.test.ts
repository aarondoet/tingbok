import { afterEach, describe, expect, it, vi } from "vitest";
import { Secret } from "./config/secret.ts";
import { log } from "./log.ts";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("log", () => {
	it("writes one JSON line per entry, with secrets redacted", () => {
		const lines: string[] = [];
		const sink = {
			stdout: (line: string) => lines.push(`out ${line}`),
			stderr: (line: string) => lines.push(`err ${line}`),
		};
		log("info", "hello", { password: new Secret("hunter2") }, sink);
		log("error", "broken", {}, sink);
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatch(
			/^out \{"level":"info","time":"[^"]+Z","msg":"hello","password":"\[redacted\]"\}\n$/,
		);
		expect(lines[1]).toMatch(/^err \{"level":"error",/);
	});

	it("writes to the process streams by default", () => {
		const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		log("warn", "careful");
		log("fatal", "dead");
		expect(out).toHaveBeenCalledWith(
			expect.stringContaining('"msg":"careful"'),
		);
		expect(err).toHaveBeenCalledWith(expect.stringContaining('"msg":"dead"'));
	});
});
