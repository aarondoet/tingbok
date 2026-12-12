/*
 * Serving the share image and the icons (§10.9): public, immutable (the hash is in the URL, so a
 * replaced file has a new one) and branding only, never protocol data.
 */
import { Readable } from "node:stream";
import type { SeoSettings } from "#lib/seo/settings.ts";
import { ICON_SIZES } from "#lib/seo/settings.ts";
import type { Database } from "../db/client.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import type { Storage } from "../storage/types.ts";

/** The stored file a public path names, or `undefined` when the settings hold no such file. */
export function assetFileId(
	settings: SeoSettings,
	area: "og-image" | "icons",
	file: string,
): string | undefined {
	if (area === "og-image") {
		const { image } = settings;
		return image && file === `${image.hash}.${image.ext}`
			? image.fileId
			: undefined;
	}
	const { favicon } = settings;
	if (!favicon) return undefined;
	if (favicon.kind === "svg" && file === `${favicon.hash}.svg`)
		return favicon.fileId;
	const match = /^([0-9a-f]{16})-(\d+)\.png$/.exec(file);
	if (match === null || match[1] !== favicon.hash) return undefined;
	const size = Number(match[2]) as (typeof ICON_SIZES)[number];
	return ICON_SIZES.includes(size) ? favicon.icons[`${size}`] : undefined;
}

/** The response for a stored file, or `undefined` when it is not there. */
export async function assetResponse(
	deps: { database: Database; storage: Storage },
	fileId: string,
): Promise<Response | undefined> {
	const row = await deps.database.query.storedFile.findFirst({
		columns: { storageKey: true, mime: true, sha256: true },
		where: { id: fileId, state: "committed" },
	});
	if (row === undefined) return undefined;
	let stored;
	try {
		stored = await deps.storage.get(row.storageKey);
	} catch (error) {
		if (error instanceof StorageNotFoundError) return undefined;
		throw error;
	}
	return new Response(Readable.toWeb(stored.body) as ReadableStream, {
		headers: {
			"content-type": row.mime,
			"content-length": String(stored.size),
			"x-content-type-options": "nosniff",
			// An SVG runs nothing and loads nothing, also when opened directly.
			"content-security-policy":
				"sandbox; default-src 'none'; style-src 'unsafe-inline'",
			"cross-origin-resource-policy": "cross-origin",
			etag: `"${row.sha256}"`,
			"cache-control": "public, max-age=31536000, immutable",
		},
	});
}
