/** The attachments of one protocol as the renderer reads them: from the rows and the storage. */
import type { Database } from "../db/client.ts";
import { findAttachment } from "../attachments/service.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import type { Storage } from "../storage/types.ts";
import type { AttachmentSource } from "./render.ts";

/** The whole object as bytes. */
export async function readBytes(
	storage: Storage,
	key: string,
): Promise<Uint8Array> {
	const { body } = await storage.get(key);
	const chunks: Buffer[] = [];
	for await (const chunk of body) chunks.push(Buffer.from(chunk as Buffer));
	return Buffer.concat(chunks);
}

export function attachmentSource(
	database: Database,
	storage: Storage,
	protocolId: string,
): AttachmentSource {
	return {
		async read(name) {
			const attachment = await findAttachment(database, protocolId, name);
			if (attachment === undefined) return undefined;
			try {
				return {
					mime: attachment.file.mime,
					access: attachment.access,
					bytes: await readBytes(storage, attachment.file.storageKey),
				};
			} catch (error) {
				if (error instanceof StorageNotFoundError) return undefined;
				throw error;
			}
		},
	};
}
