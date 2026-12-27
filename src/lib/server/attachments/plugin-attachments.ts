/*
 * The attachments of protocols for a plugin (`ctx.attachments`), for whoever its code acts for: the same rules as
 * the panel and the download route of the protocol's page. At system level the plugin's manifest declares that it
 * changes them.
 */
import type { AttachmentInfo, Attachments } from "@tingbok/plugin-sdk";
import { isFrozen } from "../collab/access.ts";
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import { isUuid, protocolRefById } from "../permissions/resources.ts";
import type { Actor } from "../permissions/types.ts";
import { webStream } from "../plugin-storage/files.ts";
import { pluginAuditActor } from "../protocol-access/plugin-actor.ts";
import { demandPermission } from "../protocols/planned.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import {
	type AttachmentDeps,
	attachmentById,
	AttachmentRefusedError,
	deleteAttachment,
	listAttachments,
	mayDownload,
	REFUSAL_CODES,
	uploadAttachment,
} from "./service.ts";
import { attachmentPolicy } from "./settings.ts";

export type PluginAttachmentDeps = AttachmentDeps & {
	/** The plugin that asks; the audit log names it. */
	pluginId: string;
	loadPolicy(): Promise<Policy>;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
	/** Refuses a system-level change the manifest does not declare. */
	demand(right: "attachments", actor: Actor): void;
};

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
	yield bytes;
}

export function pluginAttachments(
	deps: () => PluginAttachmentDeps,
): Attachments {
	/** The protocol, once whoever the plugin acts for may change its attachments. */
	const changeable = async (
		current: PluginAttachmentDeps,
		protocolId: string,
	) => {
		const actor = current.actor();
		current.demand("attachments", actor);
		const row = isUuid(protocolId)
			? await current.files.database.query.protocol.findFirst({
					columns: { id: true, typeId: true, status: true },
					where: { id: protocolId },
				})
			: undefined;
		if (!row) raise("protocol-not-found");
		const published = isFrozen(row.status);
		await demandPermission(current, actor, "core:attachment.upload", {
			kind: "protocol",
			id: row.id,
			typeId: row.typeId,
			published,
		});
		if (published) raise("protocol-read-only");
		return {
			protocolId: row.id,
			typeId: row.typeId,
			actor: pluginAuditActor(current.pluginId, actor),
			request: {},
		};
	};
	return {
		async list(protocolId) {
			const { files, loadPolicy, ...current } = deps();
			const ref = await protocolRefById(files.database, protocolId);
			if (ref === undefined) return [];
			const policy = await loadPolicy();
			const may = (access: AttachmentInfo["access"]) =>
				mayDownload(policy, current.actor(), ref, access);
			if (!may("public")) return [];
			return listAttachments(files.database, protocolId, {
				internal: may("internal"),
			});
		},
		async read(protocolId, attachmentId) {
			const { files, loadPolicy, ...current } = deps();
			const ref = await protocolRefById(files.database, protocolId);
			if (ref === undefined || !isUuid(attachmentId)) return undefined;
			const found = await attachmentById(
				files.database,
				protocolId,
				attachmentId,
			);
			if (
				found?.file.state !== "committed" ||
				!mayDownload(await loadPolicy(), current.actor(), ref, found.access)
			) {
				return undefined;
			}
			try {
				const { body, size } = await files.storage.get(found.file.storageKey);
				return {
					id: found.id,
					name: found.name,
					access: found.access,
					mime: found.file.mime,
					size,
					body: webStream(body),
				};
			} catch (error) {
				if (error instanceof StorageNotFoundError) return undefined;
				throw error;
			}
		},
		async add({ protocolId, name, access, mime, body, renameIfTaken = false }) {
			const current = deps();
			const change = await changeable(current, protocolId);
			try {
				return await uploadAttachment(current, {
					...change,
					name,
					access,
					declaredMime: mime,
					body: body instanceof Uint8Array ? once(body) : body,
					policy: await attachmentPolicy(current.files.database),
					renameIfTaken,
				});
			} catch (error) {
				if (error instanceof AttachmentRefusedError) {
					raise(REFUSAL_CODES[error.reason]);
				}
				throw error;
			}
		},
		async remove(protocolId, attachmentId) {
			const current = deps();
			const change = await changeable(current, protocolId);
			if (!isUuid(attachmentId)) return false;
			return current.files.database.transaction((tx) =>
				deleteAttachment(tx, current, { ...change, attachmentId }),
			);
		},
	};
}
