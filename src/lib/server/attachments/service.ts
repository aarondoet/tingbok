/*
 * Protocol attachments: upload, lookup, download access and removal. The bytes are stored files
 * (the stage and commit protocol of ADR 0026); this module keeps the `protocol_attachment` row, the
 * rules for names and types, and the audit entries.
 *
 * Reading never returns internal protocol text; an attachment is a file, and its access flag decides
 * who may download it (see `mayDownload`).
 */
import { and, eq, sql } from "drizzle-orm";
import { isAttachmentName } from "#lib/attachments.ts";
import type { ErrorCode } from "#lib/errors.ts";
import {
	appendAudit,
	type AuditActor,
	type AuditRequest,
} from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import { protocolAttachment } from "../db/schema/index.ts";
import type { ACCESS_VALUES } from "../db/schema/protocol.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import { StagedFileGoneError, UploadRejectedError } from "../storage/errors.ts";
import { stageUpload, type UploadPolicy } from "../storage/stage.ts";
import {
	abandonReservation,
	commitStoredFile,
	markStoredFileDeleting,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";
import { emit } from "../outbox/index.ts";

export type AttachmentAccess = (typeof ACCESS_VALUES)[number];

export type AttachmentDeps = {
	hooks: CoreHooks;
	files: StoredFileDeps;
	clock: () => Temporal.Instant;
};

/** Why an upload or a removal was refused, as the route and the remote function map it to an error. */
export class AttachmentRefusedError extends Error {
	override name = "AttachmentRefusedError";

	constructor(
		readonly reason:
			| "invalid-name"
			| "name-taken"
			| "too-large"
			| "type-not-allowed"
			| "content-mismatch",
	) {
		super(`Attachment refused: ${reason}`);
	}
}

/** The typed error of each refusal. */
export const REFUSAL_CODES: Record<
	AttachmentRefusedError["reason"],
	ErrorCode
> = {
	"invalid-name": "attachment-invalid-name",
	"name-taken": "attachment-name-taken",
	"too-large": "attachment-too-large",
	"type-not-allowed": "attachment-type-not-allowed",
	"content-mismatch": "attachment-type-not-allowed",
};

/** The first bytes of each embeddable image type. */
const SIGNATURES: Readonly<Record<string, (bytes: Uint8Array) => boolean>> = {
	"image/png": (b) =>
		[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
			(x, i) => b[i] === x,
		),
	"image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
	"image/gif": (b) =>
		String.fromCharCode(...b.subarray(0, 4)) === "GIF8" &&
		(b[4] === 0x37 || b[4] === 0x39) &&
		b[5] === 0x61,
	"image/webp": (b) =>
		String.fromCharCode(...b.subarray(0, 4)) === "RIFF" &&
		String.fromCharCode(...b.subarray(8, 12)) === "WEBP",
};

/** Whether the bytes begin the way the declared type says (only the image types are checked). */
export function matchesSignature(mime: string, head: Uint8Array): boolean {
	const check = SIGNATURES[mime];
	return check === undefined || check(head);
}

/** `name`, or `name-2.ext`, `name-3.ext`, … when the name is taken (compared ignoring case). */
export function freeName(name: string, taken: ReadonlySet<string>): string {
	if (!taken.has(name.toLowerCase())) return name;
	const dot = name.lastIndexOf(".");
	const [stem, extension] =
		dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
	for (let n = 2; ; n++) {
		const candidate = `${stem}-${n}${extension}`;
		if (!taken.has(candidate.toLowerCase())) return candidate;
	}
}

export type UploadInput = {
	protocolId: string;
	/** The protocol's meeting type, for the hook payloads. */
	typeId: string;
	name: string;
	access: AttachmentAccess;
	declaredMime: string;
	body: AsyncIterable<Uint8Array>;
	policy: UploadPolicy;
	/** Take another name when this one is taken, instead of refusing (a pasted image). */
	renameIfTaken: boolean;
	actor: AuditActor;
	request: AuditRequest;
};

/** An attachment as the panel lists it. */
export type AttachmentView = {
	id: string;
	name: string;
	access: AttachmentAccess;
	mime: string;
	size: number;
};

/**
 * Stores an upload and links it to the protocol in one transaction (the stored-file protocol:
 * stage, then commit with the row). A refused or failed upload leaves no attachment; its
 * reservation is abandoned, or removed by the cleanup job. The `attachment.upload` hook runs first (a
 * handler may veto or rename the file) and again, as an `after` event, in the committing transaction.
 */
export async function uploadAttachment(
	deps: AttachmentDeps,
	input: UploadInput,
): Promise<AttachmentView> {
	const { name: requested } = await runBefore(deps.hooks, "attachment.upload", {
		protocolId: input.protocolId,
		typeId: input.typeId,
		name: input.name,
	});
	if (!isAttachmentName(requested)) {
		throw new AttachmentRefusedError("invalid-name");
	}
	let staged;
	try {
		staged = await stageUpload(deps.files, {
			kind: "attachment",
			declaredMime: input.declaredMime,
			body: input.body,
			policy: input.policy,
		});
	} catch (error) {
		if (error instanceof UploadRejectedError) {
			throw new AttachmentRefusedError(error.reason);
		}
		throw error;
	}
	try {
		const head = await headOf(deps, staged.storageKey);
		if (!matchesSignature(staged.mime, head)) {
			throw new AttachmentRefusedError("content-mismatch");
		}
		return await deps.files.database.transaction(async (tx) => {
			await commitStoredFile(tx, staged);
			const name = await claimName(tx, { ...input, name: requested });
			const [row] = await tx
				.insert(protocolAttachment)
				.values({
					protocolId: input.protocolId,
					name,
					access: input.access,
					fileId: staged.id,
					uploadedBy: input.actor.kind === "user" ? input.actor.id : null,
					createdAt: deps.clock(),
				})
				.onConflictDoNothing()
				.returning({ id: protocolAttachment.id });
			if (!row) throw new AttachmentRefusedError("name-taken");
			await emit(tx, {
				name: "core:attachment.added",
				payload: {
					protocolId: input.protocolId,
					attachmentId: row.id,
					access: input.access,
				},
			});
			await appendAudit(
				tx,
				{
					action: "core:attachment.uploaded",
					actor: input.actor,
					target: { kind: "protocol", id: input.protocolId },
					metadata: {
						name,
						access: input.access,
						mime: staged.mime,
						size: staged.size,
					},
					request: input.request,
				},
				deps.clock,
			);
			await deps.hooks.run(
				"attachment.upload",
				{
					protocolId: input.protocolId,
					typeId: input.typeId,
					name,
					attachmentId: row.id,
				},
				{ tx },
			);
			return {
				id: row.id,
				name,
				access: input.access,
				mime: staged.mime,
				size: staged.size,
			};
		});
	} catch (error) {
		// A rolled-back commit leaves the row pending; abandoning it lets the cleanup job act at once.
		if (!(error instanceof StagedFileGoneError)) {
			await abandonReservation(deps.files, staged.id).catch(() => undefined);
		}
		throw error;
	}
}

/** The first bytes of a staged object, enough for the signature check. */
async function headOf(
	deps: AttachmentDeps,
	storageKey: string,
): Promise<Uint8Array> {
	const { body } = await deps.files.storage.get(storageKey);
	const chunks: Buffer[] = [];
	let length = 0;
	for await (const chunk of body) {
		chunks.push(chunk as Buffer);
		length += (chunk as Buffer).length;
		if (length >= 16) break;
	}
	body.destroy();
	return Buffer.concat(chunks);
}

/** The name the attachment is stored under: the requested one, or a free one when renaming is allowed. */
async function claimName(
	tx: Transaction,
	input: Pick<UploadInput, "protocolId" | "name" | "renameIfTaken">,
): Promise<string> {
	if (!input.renameIfTaken) return input.name;
	const rows = await tx.query.protocolAttachment.findMany({
		columns: { name: true },
		where: { protocolId: input.protocolId },
	});
	return freeName(
		input.name,
		new Set(rows.map((row) => row.name.toLowerCase())),
	);
}

/** An attachment of a protocol by name (ignoring case), with its file. */
export async function findAttachment(
	database: Database | Transaction,
	protocolId: string,
	name: string,
) {
	return database.query.protocolAttachment.findFirst({
		where: {
			protocolId,
			RAW: (table) =>
				// raw-sql: names are unique per protocol ignoring case (the index is on lower(name)).
				sql`lower(${table.name}) = ${name.toLowerCase()}`,
		},
		with: { file: true },
	});
}

/** An attachment of a protocol by its id, with its file (the API's download). */
export async function attachmentById(
	database: Database | Transaction,
	protocolId: string,
	attachmentId: string,
) {
	return database.query.protocolAttachment.findFirst({
		where: { id: attachmentId, protocolId },
		with: { file: true },
	});
}

/** The attachments of a protocol for the panel, sorted by name. `internal` leaves out internal ones when false. */
export async function listAttachments(
	database: Database | Transaction,
	protocolId: string,
	{ internal }: { internal: boolean },
): Promise<AttachmentView[]> {
	const rows = await database.query.protocolAttachment.findMany({
		where: { protocolId, ...(internal ? {} : { access: "public" }) },
		with: { file: true },
		orderBy: { name: "asc" },
	});
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		access: row.access,
		mime: row.file.mime,
		size: row.file.size!,
	}));
}

/**
 * Whether the actor may download an attachment of a protocol: an internal one needs
 * `core:protocol.read-internal`, a public one `core:protocol.read` (anonymous readers hold it only on
 * the published protocols of types with `anonymous_read`, which the policy knows).
 */
export function mayDownload(
	policy: Policy,
	actor: Actor,
	ref: { id: string; typeId: string; published: boolean },
	access: AttachmentAccess,
): boolean {
	const resource = { kind: "protocol" as const, ...ref };
	return access === "internal"
		? policy.can(actor, "core:protocol.read-internal", resource)
		: policy.can(actor, "core:protocol.read", resource);
}

/** Removes an attachment (false when the protocol has none with this id): its row goes and its file is marked for the cleanup job, in one transaction. */
export async function deleteAttachment(
	tx: Transaction,
	deps: Pick<AttachmentDeps, "clock" | "hooks">,
	input: {
		protocolId: string;
		attachmentId: string;
		actor: AuditActor;
		request: AuditRequest;
	},
): Promise<boolean> {
	const row = await tx.query.protocolAttachment.findFirst({
		where: { id: input.attachmentId, protocolId: input.protocolId },
	});
	if (!row) return false;
	await tx
		.delete(protocolAttachment)
		.where(
			and(
				eq(protocolAttachment.id, row.id),
				eq(protocolAttachment.protocolId, input.protocolId),
			),
		);
	await markStoredFileDeleting(tx, row.fileId, deps.clock());
	await appendAudit(
		tx,
		{
			action: "core:attachment.deleted",
			actor: input.actor,
			target: { kind: "protocol", id: input.protocolId },
			metadata: { name: row.name, access: row.access },
			request: input.request,
		},
		deps.clock,
	);
	await deps.hooks.run(
		"attachment.delete",
		{ protocolId: input.protocolId, attachmentId: row.id },
		{ tx },
	);
	return true;
}
