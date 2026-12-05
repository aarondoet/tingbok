import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StorageConfig } from "../config.ts";
import { Secret } from "../config/secret.ts";
import { checkStorage } from "./health.ts";

const local = (dir: string): StorageConfig => ({
	backend: { kind: "local", dir },
	linkKey: new Secret("k"),
	pendingGraceSeconds: 3600,
	orphanGraceSeconds: 86400,
});

describe("checkStorage", () => {
	it("is ok when the local directory exists and can be written", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tingbok-health-"));
		expect(await checkStorage(local(dir))).toEqual({
			status: "ok",
			backend: "local",
		});
	});

	it("fails when the local directory is missing, and names no path", async () => {
		const result = await checkStorage(local("/nonexistent/tingbok/storage"));
		expect(result).toEqual({ status: "fail", backend: "local" });
		expect(JSON.stringify(result)).not.toContain("nonexistent");
	});

	it("fails when the local path is a file, not a directory", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tingbok-health-"));
		const file = join(dir, "plain-file");
		writeFileSync(file, "x");
		expect(await checkStorage(local(file))).toEqual({
			status: "fail",
			backend: "local",
		});
	});

	it("is unknown for S3, which is not probed on every readiness request", async () => {
		expect(
			await checkStorage({
				backend: {
					kind: "s3",
					endpoint: undefined,
					region: "eu-central-1",
					bucket: "b",
					accessKeyId: "a",
					secretAccessKey: new Secret("s"),
					forcePathStyle: false,
				},
				linkKey: new Secret("k"),
				pendingGraceSeconds: 1,
				orphanGraceSeconds: 1,
			}),
		).toEqual({ status: "unknown", backend: "s3" });
	});
});
