/**
 * Stored files (SPEC §10.3, ADR 0026). `createStorage` picks the adapter from the configuration;
 * `startStorage` creates the instance's client at startup (the local directory must exist and be
 * writable); `storage()` returns it. Callers reach files through `stored_file`: see `stage.ts`
 * for the upload protocol and `cleanup.ts` for the jobs that finish abandoned or deleted files.
 */
import { mkdir } from "node:fs/promises";
import type { Config, StorageConfig } from "../config.ts";
import { type Logger, logger } from "../log.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createLocalStorage } from "./local.ts";
import { createS3Storage } from "./s3.ts";
import type { Storage } from "./types.ts";

export type { Storage, StorageObject, StoredBytes } from "./types.ts";
export {
	InvalidKeyError,
	InvalidLinkError,
	StagedFileGoneError,
	StorageError,
	StorageNotFoundError,
	UploadRejectedError,
} from "./errors.ts";

/** The adapter the configuration selects. */
export function createStorage(
	config: StorageConfig,
	clock: () => Temporal.Instant = () => Temporal.Now.instant(),
): Storage {
	const { backend } = config;
	if (backend.kind === "local") {
		return createLocalStorage({
			dir: backend.dir,
			linkKey: config.linkKey.reveal(),
			clock,
		});
	}
	return createS3Storage({
		endpoint: backend.endpoint,
		region: backend.region,
		bucket: backend.bucket,
		accessKeyId: backend.accessKeyId,
		secretAccessKey: backend.secretAccessKey.reveal(),
		forcePathStyle: backend.forcePathStyle,
	});
}

let current: Storage | undefined;

type StartOptions = {
	exit?: (code: number) => never;
	log?: Pick<Logger, "fatal">;
};

/**
 * Creates the instance's storage client. A local directory is created when missing; when it
 * cannot be created, the instance logs why and ends with code 1, like the database does.
 */
export async function startStorage(
	config: Config,
	{ exit = process.exit, log = logger }: StartOptions = {},
): Promise<void> {
	const { backend } = config.storage;
	if (backend.kind === "local") {
		try {
			await mkdir(backend.dir, { recursive: true });
		} catch (error) {
			log.fatal(
				{ err: error },
				"Could not create the stored-file directory (STORAGE_LOCAL_DIR); check that it is a writable volume shared by every instance",
			);
			return exit(1);
		}
	}
	current = createStorage(config.storage);
}

/** The instance's storage client. */
export function storage(): Storage {
	if (!current) throw new Error("Storage was used before startStorage()");
	return current;
}

/** Forgets the client (tests and shutdown). */
export function stopStorage(): void {
	current = undefined;
}
