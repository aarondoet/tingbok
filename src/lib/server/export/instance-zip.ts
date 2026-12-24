/*
 * The contents of an instance export (ADR 0073): every dataset of core and of the running plugins as JSON
 * lines, a folder per protocol, the files core's records name, and a manifest. Each record is read in its own
 * short transaction, so the export is no snapshot of one instant.
 */
import { Readable } from "node:stream";
import type { DatasetRecord } from "@tingbok/plugin-sdk";
import type {
	DatasetInfo,
	DatasetRunner,
} from "@tingbok/plugin-sdk/runtime/server";
import type { Database } from "../db/client.ts";
import type { Actor } from "../permissions/types.ts";
import {
	readProtocolText,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import type { Storage } from "../storage/types.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { fileIdsIn } from "./core-datasets.ts";
import {
	addStoredFile,
	folderProtocol,
	jsonText,
	writeProtocolFolder,
} from "./protocol-folder.ts";
import type { ZipWriter } from "./zip.ts";

export const INSTANCE_FORMAT = "tingbok-instance";
/** Raised when an older reader would misread the files; an addition keeps it. */
export const INSTANCE_FORMAT_VERSION = 1;

/** Records read from a dataset at once. */
const PAGE = 200;

/** The export runs for the system: an admin asked for all data, internal text included. */
const SYSTEM: Actor = { kind: "system" };

/** The datasets whose records name stored files by `fileId`. */
const WITH_FILES = new Set(["core/pdf-templates", "core/instance-settings"]);

export type InstanceManifest = {
	format: typeof INSTANCE_FORMAT;
	formatVersion: number;
	createdAt: string;
	/** The version of the app that wrote it. */
	version: string;
	datasets: {
		key: string;
		schemaVersion: number;
		records: number;
		path: string;
	}[];
	/** How many protocol folders there are. */
	protocols: number;
	/** The paths of files whose bytes are missing from storage. */
	missingFiles: string[];
};

export type InstanceZipDeps = {
	database: Database;
	access: ProtocolAccessDeps;
	storage: Storage;
	datasets: Pick<DatasetRunner, "all" | "list" | "export">;
	appVersion: string;
};

/** Where a dataset's records are in the archive: `data/builtin.people/people.jsonl`. */
export function datasetPath({
	plugin,
	name,
}: Pick<DatasetInfo, "plugin" | "name">): string {
	return `data/${plugin.replace(":", ".")}/${name}.jsonl`;
}

/** Every record of a dataset, page by page. */
async function* recordsOf(
	datasets: InstanceZipDeps["datasets"],
	key: string,
): AsyncGenerator<DatasetRecord> {
	let cursor: string | undefined;
	do {
		const page = await datasets.list(key, {
			limit: PAGE,
			...(cursor === undefined ? {} : { cursor }),
		});
		if (page.refs.length > 0) {
			yield* await datasets.export(
				key,
				page.refs.map((ref) => ref.id),
			);
		}
		cursor = page.cursor;
	} while (cursor !== undefined);
}

/** Writes the whole export into `zip` and ends it. */
export async function writeInstanceZip(
	deps: InstanceZipDeps,
	zip: ZipWriter,
	createdAt: Temporal.Instant,
): Promise<InstanceManifest> {
	const datasets: InstanceManifest["datasets"] = [];
	const protocolIds: string[] = [];
	const fileIds = new Set<string>();
	for (const info of deps.datasets.all()) {
		if (!info.bulkExport) continue;
		let records = 0;
		const lines = async function* () {
			for await (const record of recordsOf(deps.datasets, info.key)) {
				records += 1;
				if (info.key === "core/protocols") protocolIds.push(record.id);
				if (WITH_FILES.has(info.key)) {
					for (const id of fileIdsIn(record.data)) fileIds.add(id);
				}
				yield Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
			}
		};
		const path = datasetPath(info);
		await zip.add(path, Readable.from(lines()), { compress: true });
		datasets.push({
			key: info.key,
			schemaVersion: info.schemaVersion,
			records,
			path,
		});
	}

	const missingFiles: string[] = [];
	let protocols = 0;
	for (const id of protocolIds) {
		const missing = await addProtocol(deps, zip, id, createdAt);
		// Deleted since its record was written.
		if (missing === undefined) continue;
		protocols += 1;
		missingFiles.push(...missing);
	}
	for (const id of fileIds) {
		const path = `files/${id}`;
		const file = await deps.database.query.storedFile.findFirst({
			where: { id, state: "committed" },
		});
		if (
			file === undefined ||
			!(await addStoredFile(deps.storage, zip, { ...file, path }))
		) {
			missingFiles.push(path);
		}
	}

	const manifest: InstanceManifest = {
		format: INSTANCE_FORMAT,
		formatVersion: INSTANCE_FORMAT_VERSION,
		createdAt: createdAt.toString(),
		version: deps.appVersion,
		datasets,
		protocols,
		missingFiles,
	};
	await zip.add("manifest.json", jsonText(manifest), { compress: true });
	zip.end();
	return manifest;
}

/** Writes one protocol's folder; `undefined` when the protocol is gone. */
async function addProtocol(
	deps: InstanceZipDeps,
	zip: ZipWriter,
	id: string,
	createdAt: Temporal.Instant,
): Promise<string[] | undefined> {
	const protocol = await folderProtocol(deps.database, { id });
	const read = (version: "internal" | "public") =>
		readProtocolText(deps.access, id, SYSTEM, { version });
	const internal = await read("internal");
	const publicText = await read("public");
	if (
		protocol === undefined ||
		internal === undefined ||
		publicText === undefined
	) {
		return undefined;
	}
	return writeProtocolFolder(deps, {
		zip,
		prefix: `protocols/${protocol.slug}/`,
		protocol,
		texts: [
			{ version: "internal", text: internal },
			{ version: "public", text: publicText },
		],
		internal: true,
		createdAt,
		appVersion: deps.appVersion,
	});
}
