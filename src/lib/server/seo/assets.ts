/*
 * Changing the share image and the favicon (§10.9). Files are never written in a transaction: they
 * are staged first (a `pending` row and the object), then one transaction commits them, marks the
 * replaced files `deleting` and stores the setting with its audit entry, bus invalidation and event.
 * A conflict with another writer rolls the transaction back; the staged files are cleaned up after
 * their grace period.
 */
import { createHash } from "node:crypto";
import type { SeoSettings } from "#lib/seo/settings.ts";
import { ICON_SIZES, MAX_IMAGE_BYTES } from "#lib/seo/settings.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import { readInstanceSetting } from "../db/instance-settings.ts";
import { stageUpload } from "../storage/stage.ts";
import {
	commitStoredFile,
	markStoredFileDeleting,
	type StagedFile,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import { inspectShareImage, prepareFavicon } from "./images.ts";
import { saveSeoSettings, seoSetting, type SaveDeps } from "./settings.ts";

export type AssetDeps = SaveDeps & {
	files: StoredFileDeps;
	database: Database;
	clock: () => Temporal.Instant;
};

/** Another writer changed the settings first: nothing was changed. */
export class SettingsConflictError extends Error {
	override name = "SettingsConflictError";
}

type Change = { actor: AuditActor; request?: AuditRequest };

async function* once(bytes: Uint8Array) {
	yield bytes;
}

function stage(
	deps: AssetDeps,
	kind: string,
	mime: string,
	bytes: Uint8Array,
): Promise<StagedFile> {
	return stageUpload(deps.files, {
		kind,
		declaredMime: mime,
		body: once(bytes),
		policy: { maxBytes: MAX_IMAGE_BYTES, mimeTypes: [mime] },
	});
}

/** The files a settings value holds, to mark them deleting when it is replaced. */
function filesOf(settings: SeoSettings, part: "image" | "favicon"): string[] {
	if (part === "image") return settings.image ? [settings.image.fileId] : [];
	const { favicon } = settings;
	return favicon ? [favicon.fileId, ...Object.values(favicon.icons)] : [];
}

/** Commits the staged files and swaps one part of the settings, in one transaction. */
async function swap(
	deps: AssetDeps,
	change: Change,
	staged: StagedFile[],
	part: "image" | "favicon",
	next: (current: SeoSettings) => SeoSettings,
): Promise<void> {
	await deps.database.transaction(async (tx: Transaction) => {
		const { value: before, version } = await readInstanceSetting(
			tx,
			seoSetting,
		);
		for (const file of staged) await commitStoredFile(tx, file);
		const after = next(before);
		const now = deps.clock();
		for (const id of filesOf(before, part))
			await markStoredFileDeleting(tx, id, now);
		const saved = await saveSeoSettings(tx, deps, {
			value: after,
			before,
			expectedVersion: version,
			...change,
		});
		if (!saved)
			throw new SettingsConflictError("The settings changed meanwhile");
	});
}

const prefixOf = (file: StagedFile) => file.sha256.slice(0, 16);

/** Replaces the share image; throws `ImageRefusedError` for an unusable file. */
export async function uploadShareImage(
	deps: AssetDeps,
	bytes: Uint8Array,
	change: Change,
): Promise<void> {
	const info = await inspectShareImage(bytes);
	const file = await stage(deps, "seo-image", info.mime, bytes);
	await swap(deps, change, [file], "image", (current) => ({
		...current,
		image: {
			fileId: file.id,
			hash: prefixOf(file),
			ext: info.ext,
			width: info.width,
			height: info.height,
		},
	}));
}

/** Replaces the favicon and its generated icons; throws `ImageRefusedError` for an unusable file. */
export async function uploadFavicon(
	deps: AssetDeps,
	bytes: Uint8Array,
	change: Change,
): Promise<void> {
	const prepared = await prepareFavicon(bytes);
	const original = await stage(
		deps,
		"seo-favicon",
		prepared.mime,
		prepared.bytes,
	);
	const icons = {} as Record<(typeof ICON_SIZES)[number], StagedFile>;
	for (const size of ICON_SIZES) {
		icons[size] = await stage(
			deps,
			"seo-favicon",
			"image/png",
			prepared.icons[size],
		);
	}
	// The hash names the public URLs, so it follows the sanitised file (not the upload).
	const hash = createHash("sha256")
		.update(prepared.bytes)
		.digest("hex")
		.slice(0, 16);
	await swap(
		deps,
		change,
		[original, ...Object.values(icons)],
		"favicon",
		(current) => ({
			...current,
			favicon: {
				kind: prepared.kind,
				hash,
				fileId: original.id,
				icons: {
					"32": icons[32].id,
					"180": icons[180].id,
					"192": icons[192].id,
				},
			},
		}),
	);
}

/** Removes the share image or the favicon: the defaults serve again, the files are marked `deleting`. */
export async function removeAsset(
	deps: AssetDeps,
	part: "image" | "favicon",
	change: Change,
): Promise<void> {
	await swap(deps, change, [], part, (current) => {
		const rest = { ...current };
		delete rest[part];
		return part === "image" ? { ...rest, imageAlt: undefined } : rest;
	});
}
