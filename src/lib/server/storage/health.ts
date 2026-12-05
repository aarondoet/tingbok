/**
 * The readiness check of stored files. The local backend is ready when its directory exists and
 * this process may write to it. Nothing is written: a probe file on every readiness request would
 * load the shared volume for no gain. The S3 backend would need a request per probe, so it is
 * reported as `unknown` and left to the uploads, which fail when it is unreachable.
 */
import { access, constants, stat } from "node:fs/promises";
import type { StorageConfig } from "../config.ts";

export type StorageCheck = {
	status: "ok" | "fail" | "unknown";
	backend?: "local" | "s3";
};

export async function checkStorage(
	config: StorageConfig,
): Promise<StorageCheck> {
	const { backend } = config;
	if (backend.kind === "s3") return { status: "unknown", backend: "s3" };
	try {
		if (!(await stat(backend.dir)).isDirectory()) {
			return { status: "fail", backend: "local" };
		}
		await access(backend.dir, constants.W_OK);
		return { status: "ok", backend: "local" };
	} catch {
		return { status: "fail", backend: "local" };
	}
}
