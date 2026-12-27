/*
 * PDF exports of a protocol (SPEC 10.5): who may download which version, and where the bytes come from.
 *
 * - `version` is `public` (the default) or `internal`; `internal` without `core:protocol.read-internal`
 *   is a 403, never a silent downgrade. A reader without `core:protocol.read` gets a 403 (401 when
 *   anonymous); a protocol that does not exist is `undefined` (404).
 * - A published protocol is served from its stored `protocol_export` file of that version. Until the
 *   publishing flow stores them (P7-4), or for a version without a stored file, it is rendered from the
 *   frozen text like any other protocol.
 * - A protocol that is not published is rendered from its current text (redacted for `public`) with the
 *   status watermark.
 * - A block export (`blockRef` is the block's `id`) is always the public version.
 *
 * Internal text reaches this module only through `readProtocolText`.
 */
import type { Database } from "../db/client.ts";
import { raise } from "../errors.ts";
import { type CoreHooks } from "../hook-points.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import {
	readProtocolText,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import type { Storage } from "../storage/types.ts";
import { readBytes } from "./attachment-source.ts";
import type { Display, DisplayContext } from "#lib/editor/preview/display.ts";
import { isBlock, type BlockNode } from "#lib/editor/preview/render.ts";
import { parse, type ParseOptions } from "#lib/syntax/parse.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import type { PdfPool } from "./pool.ts";
import { dateTextOf } from "../protocols/list.ts";
import {
	renderExport,
	type AttachmentSource,
	type PdfTemplate,
	type ExportVersion,
} from "./render.ts";

export type ExportDeps = {
	database: Database;
	access: ProtocolAccessDeps;
	policy: Policy;
	hooks: CoreHooks;
	storage: Storage;
	pool: Pick<PdfPool, "render">;
	attachments: (protocolId: string) => AttachmentSource;
	parseOptions: ParseOptions;
	/** Prepares the text for the reader of the file (`displayOf` with the running plugins' syntax). */
	display: (context: DisplayContext) => Display;
	clock: () => Temporal.Instant;
	/** The template of the meeting type's exports and its version number. */
	template: (
		typeId: string,
	) => Promise<{ template: PdfTemplate; version: number }>;
	/** The time zone of the protocol, for the "generated at" text. */
	timeZone: (protocolId: string) => Promise<string>;
};

export type ExportRequest = {
	slug: string;
	actor: Actor;
	/** The `version` query parameter as sent. */
	version: string | null;
	/** The block's `id`, for a block export. */
	blockRef?: string;
	/** The locale of the request, for the texts of the template. */
	locale: string;
};

export type PdfFile = {
	bytes: Uint8Array;
	filename: string;
	/** The version of the template the file was rendered with (`undefined` for a stored file). */
	templateVersion?: number;
};

/** The first block whose front matter `id` is `ref`, with its source text. */
function findBlock(
	text: string,
	options: ParseOptions,
	ref: string,
): string | undefined {
	for (const node of parse(text, options).children) {
		if (!isBlock(node)) continue;
		const block = node as unknown as BlockNode;
		if (block.frontMatter.error !== undefined) continue;
		if (block.frontMatter.data.id !== ref) continue;
		return text.slice(block.position.start.offset, block.position.end.offset);
	}
	return undefined;
}

/** The bytes of a stored export, or `undefined` when there is none (or its object is gone). */
export async function storedExport(
	deps: Pick<ExportDeps, "database" | "storage">,
	protocolId: string,
	version: ExportVersion,
	kind = "protocol",
): Promise<Uint8Array | undefined> {
	const row = await deps.database.query.protocolExport.findFirst({
		where: { protocolId, kind, access: version },
		with: { file: true },
	});
	if (row === undefined || row.file.state !== "committed") return undefined;
	try {
		return await readBytes(deps.storage, row.file.storageKey);
	} catch (error) {
		if (error instanceof StorageNotFoundError) return undefined;
		throw error;
	}
}

/** Resolves the PDF a request asks for; `undefined` when the protocol or the block does not exist. */
export async function exportProtocolPdf(
	deps: ExportDeps,
	request: ExportRequest,
): Promise<PdfFile | undefined> {
	const { actor } = request;
	if (
		request.version !== null &&
		request.version !== "public" &&
		request.version !== "internal"
	) {
		raise("invalid-input");
	}
	const row = await deps.database.query.protocol.findFirst({
		columns: {
			id: true,
			slug: true,
			typeId: true,
			status: true,
			startsAtLocal: true,
			dateOnly: true,
		},
		with: { type: { columns: { id: true, name: true, shortName: true } } },
		where: { slug: request.slug },
	});
	if (row === undefined) return undefined;
	const ref = {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: row.status === "published" || row.status === "publishing",
	};
	if (!deps.policy.can(actor, "core:protocol.read", ref)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	// Block exports are public by rule, whatever `version` says.
	const version: ExportVersion =
		request.blockRef !== undefined
			? "public"
			: ((request.version ?? "public") as ExportVersion);
	if (
		version === "internal" &&
		!deps.policy.can(actor, "core:protocol.read-internal", ref)
	) {
		raise("forbidden");
	}

	const filename =
		request.blockRef === undefined
			? `${row.slug}.pdf`
			: `${row.slug}-${request.blockRef}.pdf`;

	if (request.blockRef === undefined && row.status === "published") {
		const stored = await storedExport(deps, row.id, version);
		if (stored !== undefined) return { bytes: stored, filename };
	}

	// Reading was allowed above and the protocol exists, so the text exists.
	let text: string | undefined = (await readProtocolText(
		deps.access,
		row.id,
		actor,
		{ version },
	))!;
	if (request.blockRef !== undefined) {
		text = findBlock(text, deps.parseOptions, request.blockRef);
		if (text === undefined) return undefined;
	}

	const zone = await deps.timeZone(row.id);
	const date = dateTextOf(row);
	const { template, version: templateVersion } = await deps.template(
		row.typeId,
	);
	const rendered = await renderExport({
		text,
		version,
		protocol: {
			id: row.id,
			title: `${row.type.name} ${date}`,
			date,
			status: row.status,
		},
		type: row.type,
		template,
		parseOptions: deps.parseOptions,
		display: deps.display({
			locale: request.locale,
			timeZone: zone,
			inApp: false,
		}),
		attachments: deps.attachments(row.id),
		hooks: deps.hooks,
		generatedAt: deps
			.clock()
			.toZonedDateTimeISO(zone)
			.toPlainDateTime()
			.toString({ smallestUnit: "minute" })
			.replace("T", " "),
		lang: request.locale,
	});
	return {
		bytes: await deps.pool.render(rendered),
		filename,
		templateVersion,
	};
}
