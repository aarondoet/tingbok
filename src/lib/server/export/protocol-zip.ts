/*
 * The ZIP of one protocol (ADR 0073): its text in the chosen version, its attachments of that access level and
 * a manifest. Written while it is sent, never stored. The rules are those of the PDF export: `public` is the
 * default, `internal` without `core:protocol.read-internal` is a 403, never a silent downgrade, and a reader
 * without `core:protocol.read` gets a 403 (401 when anonymous).
 */
import type { Readable } from "node:stream";
import type { Database } from "../db/client.ts";
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import {
	readProtocolText,
	type ProtocolAccessDeps,
	type TextVersion,
} from "../protocol-access/index.ts";
import type { Logger } from "../log.ts";
import type { Storage } from "../storage/types.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { folderProtocol, writeProtocolFolder } from "./protocol-folder.ts";
import { createZip } from "./zip.ts";

export type ProtocolZipDeps = {
	database: Database;
	access: ProtocolAccessDeps;
	policy: Policy;
	storage: Storage;
	clock: () => Temporal.Instant;
	appVersion: string;
	log: Pick<Logger, "warn">;
};

export type ProtocolZip = { stream: Readable; filename: string };

/**
 * Starts the ZIP a request asks for; `undefined` when the protocol does not exist. Everything that can refuse
 * the request happens before the first byte. A failure after that breaks the download off.
 */
export async function protocolZip(
	deps: ProtocolZipDeps,
	request: {
		protocol: { id: string } | { slug: string };
		actor: Actor;
		/** The `version` query parameter as sent. */
		version: string | null;
	},
): Promise<ProtocolZip | undefined> {
	const { actor } = request;
	const version = versionOf(request.version);
	const protocol = await folderProtocol(deps.database, request.protocol);
	if (protocol === undefined) return undefined;
	const ref = {
		kind: "protocol" as const,
		id: protocol.id,
		typeId: protocol.typeId,
		published:
			protocol.status === "published" || protocol.status === "publishing",
	};
	if (!deps.policy.can(actor, "core:protocol.read", ref)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	const text = await readProtocolText(deps.access, protocol.id, actor, {
		version,
	});
	// Deleted since the row was read.
	if (text === undefined) return undefined;

	const createdAt = deps.clock();
	const zip = createZip(createdAt);
	writeProtocolFolder(deps, {
		zip,
		prefix: "",
		protocol,
		texts: [{ version, text }],
		internal: version === "internal",
		createdAt,
		appVersion: deps.appVersion,
	}).then(
		(missing) => {
			if (missing.length > 0) {
				deps.log.warn(
					{ protocolId: protocol.id, missing: missing.length },
					"A protocol ZIP lacks attachments whose files are missing from storage",
				);
			}
			zip.end();
		},
		(error: Error) => zip.fail(error),
	);
	return {
		stream: zip.output,
		filename: `${protocol.slug}${version === "internal" ? "-internal" : ""}.zip`,
	};
}

function versionOf(version: string | null): TextVersion {
	if (version === null || version === "public") return "public";
	if (version === "internal") return "internal";
	return raise("invalid-input");
}
