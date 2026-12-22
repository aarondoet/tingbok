/*
 * PDF templates (§10.5): named templates in the database, each saved change a new version, with the
 * assets of a version in storage. A meeting type selects a template; without one the template that
 * ships in the repository applies (version 1).
 *
 * Every write is one transaction with its audit entry. Saving copies the asset list of the latest
 * version, so a version keeps exactly the files it was saved with (old exports stay reproducible).
 */
import { eq, inArray } from "drizzle-orm";
import type { Temporal } from "#lib/time/temporal.ts";
import {
	appendAudit,
	type AuditActor,
	type AuditRequest,
} from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
	pdfTemplate,
	pdfTemplateAsset,
	pdfTemplateVersion,
} from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import {
	StorageNotFoundError,
	UploadRejectedError,
} from "../storage/errors.ts";
import { stageUpload, type UploadPolicy } from "../storage/stage.ts";
import { matchesSignature } from "../attachments/service.ts";
import { sanitizeSvg, SvgRejectedError } from "../seo/svg.ts";
import {
	abandonReservation,
	commitStoredFile,
	markStoredFileDeleting,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import type { Storage } from "../storage/types.ts";
import { readBytes } from "./attachment-source.ts";
import { DEFAULT_TEMPLATE } from "./default-template.ts";
import type { PdfTemplate } from "./render.ts";

/** The version number of the template that ships in the repository. */
export const DEFAULT_TEMPLATE_VERSION = 1;

/** What an asset may be: images and fonts, up to 2 MiB. */
export const ASSET_POLICY: UploadPolicy = {
	maxBytes: 2 * 1024 * 1024,
	mimeTypes: [
		"image/png",
		"image/jpeg",
		"image/gif",
		"image/webp",
		"image/svg+xml",
		"font/woff",
		"font/woff2",
	],
};

export type TemplateTexts = Pick<
	PdfTemplate,
	"html" | "css" | "header" | "footer"
>;

export type TemplateContext = {
	actor: AuditActor;
	request: AuditRequest;
	clock: () => Temporal.Instant;
};

export type TemplateAssetView = { name: string; mime: string; size: number };

export type TemplateView = {
	id: string;
	name: string;
	version: number;
	texts: TemplateTexts;
	assets: TemplateAssetView[];
	/** Every version, newest first. */
	versions: { version: number; createdAt: Temporal.Instant }[];
};

/** The name of an asset from a file name: lower-case letters, digits and underscores, starting with a letter. */
export function assetNameFromFile(fileName: string): string {
	const dot = fileName.lastIndexOf(".");
	const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
	const cleaned = stem
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "_")
		.replaceAll(/^_+|_+$/g, "");
	const named = /^[a-z]/.test(cleaned) ? cleaned : `a${cleaned}`;
	return named.slice(0, 40);
}

/**
 * An uploaded SVG asset, stored as its sanitised text: no script, event handler, external reference or
 * embedded document (the same rules as the search-engine images, SPEC §10.9). A file that cannot be read
 * safely, or is not UTF-8 text, is refused. The stored file is the sanitised one.
 */
export async function* sanitizedSvgBody(
	body: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of body) {
		size += chunk.byteLength;
		if (size > ASSET_POLICY.maxBytes) raise("attachment-too-large");
		chunks.push(chunk);
	}
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(
			Buffer.concat(chunks),
		);
		yield new TextEncoder().encode(sanitizeSvg(text));
	} catch (error) {
		if (error instanceof SvgRejectedError || error instanceof TypeError) {
			raise("attachment-type-not-allowed");
		}
		throw error;
	}
}

/** The first bytes of the font types, and of SVG as text; images are checked like attachments. */
export function assetMatchesSignature(mime: string, head: Uint8Array): boolean {
	const text = (n: number) => String.fromCharCode(...head.subarray(0, n));
	if (mime === "font/woff2") return text(4) === "wOF2";
	if (mime === "font/woff") return text(4) === "wOFF";
	if (mime === "image/svg+xml") {
		return /^\s*(<\?xml|<svg|<!--|<!DOCTYPE svg)/i.test(
			Buffer.from(head.subarray(0, 256)).toString("utf8"),
		);
	}
	return true;
}

/** The templates for the list, each with its latest version and the types that use it. */
export async function listTemplates(database: Database) {
	const rows = await database.query.pdfTemplate.findMany({
		orderBy: { name: "asc" },
		with: {
			versions: {
				columns: { version: true, createdAt: true },
				orderBy: { version: "desc" },
				limit: 1,
			},
		},
	});
	const types = await database.query.meetingType.findMany({
		columns: { id: true, name: true, templateId: true },
		orderBy: { name: "asc" },
	});
	return {
		templates: rows.map((row) => ({
			id: row.id,
			name: row.name,
			version: row.versions[0]!.version,
			updatedAt: row.versions[0]!.createdAt,
			usedBy: types
				.filter((type) => type.templateId === row.id)
				.map((type) => type.name),
		})),
		types: types.map(({ id, name, templateId }) => ({
			id,
			name,
			templateId,
		})),
	};
}

/** One template with its current texts and assets; `undefined` when it does not exist. */
export async function getTemplate(
	database: Database,
	id: string,
): Promise<TemplateView | undefined> {
	const row = await database.query.pdfTemplate.findFirst({
		where: { id },
		with: {
			versions: {
				orderBy: { version: "desc" },
				with: { assets: { with: { file: true }, orderBy: { name: "asc" } } },
			},
		},
	});
	if (row === undefined) return undefined;
	const [current] = row.versions;
	return {
		id: row.id,
		name: row.name,
		version: current!.version,
		texts: {
			html: current!.html,
			css: current!.css,
			header: current!.header,
			footer: current!.footer,
		},
		assets: current!.assets.map((asset) => ({
			name: asset.name,
			mime: asset.file.mime,
			size: asset.file.size!,
		})),
		versions: row.versions.map(({ version, createdAt }) => ({
			version,
			createdAt,
		})),
	};
}

/** Inserts a version with the given texts and the assets (name to file id) of it. */
async function insertVersion(
	tx: Transaction,
	templateId: string,
	texts: TemplateTexts,
	assets: ReadonlyMap<string, string>,
	context: TemplateContext,
): Promise<number> {
	const [row] = await tx
		.insert(pdfTemplateVersion)
		.values({
			templateId,
			...texts,
			createdAt: context.clock(),
			createdBy: context.actor.kind === "user" ? context.actor.id : null,
		})
		.returning({ version: pdfTemplateVersion.version });
	if (assets.size > 0) {
		await tx.insert(pdfTemplateAsset).values(
			[...assets].map(([name, fileId]) => ({
				version: row!.version,
				name,
				fileId,
			})),
		);
	}
	return row!.version;
}

/** The latest version of a template with its assets as a name to file id map; refuses a missing template. */
async function latest(tx: Transaction, templateId: string) {
	const row = await tx.query.pdfTemplateVersion.findFirst({
		where: { templateId },
		orderBy: { version: "desc" },
		with: { assets: true },
	});
	if (row === undefined) raise("template-not-found");
	return {
		texts: {
			html: row.html,
			css: row.css,
			header: row.header,
			footer: row.footer,
		},
		assets: new Map(row.assets.map((a) => [a.name, a.fileId])),
	};
}

/** Creates a template whose first version is the default template; refuses a taken name. */
export async function createTemplate(
	tx: Transaction,
	input: { name: string },
	context: TemplateContext,
): Promise<string> {
	const [row] = await tx
		.insert(pdfTemplate)
		.values({ name: input.name, createdAt: context.clock() })
		.onConflictDoNothing()
		.returning({ id: pdfTemplate.id });
	if (row === undefined) raise("template-name-taken");
	const version = await insertVersion(
		tx,
		row.id,
		DEFAULT_TEMPLATE,
		new Map(),
		context,
	);
	await appendAudit(
		tx,
		{
			action: "core:template.created",
			actor: context.actor,
			target: { kind: "template", id: row.id },
			metadata: { name: input.name, version },
			request: context.request,
		},
		context.clock,
	);
	return row.id;
}

/** Saves the texts (and the name) as a new version; returns its number. */
export async function saveTemplate(
	tx: Transaction,
	id: string,
	input: TemplateTexts & { name: string },
	context: TemplateContext,
): Promise<number> {
	const before = await latest(tx, id);
	const { name, ...texts } = input;
	const taken = await tx.query.pdfTemplate.findFirst({
		columns: { id: true },
		where: { name, id: { ne: id } },
	});
	if (taken !== undefined) raise("template-name-taken");
	await tx.update(pdfTemplate).set({ name }).where(eq(pdfTemplate.id, id));
	const version = await insertVersion(tx, id, texts, before.assets, context);
	await appendAudit(
		tx,
		{
			action: "core:template.saved",
			actor: context.actor,
			target: { kind: "template", id },
			metadata: { name, version },
			request: context.request,
		},
		context.clock,
	);
	return version;
}

/** Saves the default template's texts as a new version (the assets stay); returns its number. */
export async function resetTemplate(
	tx: Transaction,
	id: string,
	context: TemplateContext,
): Promise<number> {
	const before = await latest(tx, id);
	const version = await insertVersion(
		tx,
		id,
		DEFAULT_TEMPLATE,
		before.assets,
		context,
	);
	await appendAudit(
		tx,
		{
			action: "core:template.reset",
			actor: context.actor,
			target: { kind: "template", id },
			metadata: { version },
			request: context.request,
		},
		context.clock,
	);
	return version;
}

/** Deletes a template with its versions; types that used it fall back to the default. Its files go to cleanup. */
export async function deleteTemplate(
	tx: Transaction,
	id: string,
	context: TemplateContext,
): Promise<void> {
	const row = await tx.query.pdfTemplate.findFirst({
		columns: { name: true },
		where: { id },
		with: { versions: { columns: { version: true } } },
	});
	if (row === undefined) raise("template-not-found");
	const assets = await tx
		.select({ fileId: pdfTemplateAsset.fileId })
		.from(pdfTemplateAsset)
		.where(
			inArray(
				pdfTemplateAsset.version,
				row.versions.map((v) => v.version),
			),
		);
	await tx.delete(pdfTemplate).where(eq(pdfTemplate.id, id));
	for (const fileId of new Set(assets.map((a) => a.fileId))) {
		await markStoredFileDeleting(tx, fileId, context.clock());
	}
	await appendAudit(
		tx,
		{
			action: "core:template.deleted",
			actor: context.actor,
			target: { kind: "template", id },
			metadata: { name: row.name },
			request: context.request,
		},
		context.clock,
	);
}

/**
 * Stores an uploaded asset and saves a new version that lists it (replacing an asset of the same
 * name). Refuses a file that is too large, of another type, or whose first bytes do not fit its type.
 */
export async function addAsset(
	files: StoredFileDeps,
	input: {
		templateId: string;
		name: string;
		declaredMime: string;
		body: AsyncIterable<Uint8Array>;
	},
	context: TemplateContext,
): Promise<number> {
	let staged;
	try {
		staged = await stageUpload(files, {
			kind: "template-asset",
			declaredMime: input.declaredMime,
			body:
				input.declaredMime === "image/svg+xml"
					? sanitizedSvgBody(input.body)
					: input.body,
			policy: ASSET_POLICY,
		});
	} catch (error) {
		if (error instanceof UploadRejectedError) {
			raise(
				error.reason === "too-large"
					? "attachment-too-large"
					: "attachment-type-not-allowed",
			);
		}
		throw error;
	}
	const head = (await readBytes(files.storage, staged.storageKey)).subarray(
		0,
		512,
	);
	if (
		!assetMatchesSignature(staged.mime, head) ||
		!matchesSignature(staged.mime, head)
	) {
		await abandonReservation(files, staged.id);
		raise("attachment-type-not-allowed");
	}
	return files.database.transaction(async (tx) => {
		const before = await latest(tx, input.templateId);
		await commitStoredFile(tx, staged);
		const assets = new Map(before.assets).set(input.name, staged.id);
		const version = await insertVersion(
			tx,
			input.templateId,
			before.texts,
			assets,
			context,
		);
		await appendAudit(
			tx,
			{
				action: "core:template.asset-added",
				actor: context.actor,
				target: { kind: "template", id: input.templateId },
				metadata: { name: input.name, mime: staged.mime, version },
				request: context.request,
			},
			context.clock,
		);
		return version;
	});
}

/** Saves a new version without the asset; the file stays for the older versions. */
export async function removeAsset(
	tx: Transaction,
	input: { templateId: string; name: string },
	context: TemplateContext,
): Promise<number> {
	const before = await latest(tx, input.templateId);
	if (!before.assets.delete(input.name)) raise("template-asset-not-found");
	const version = await insertVersion(
		tx,
		input.templateId,
		before.texts,
		before.assets,
		context,
	);
	await appendAudit(
		tx,
		{
			action: "core:template.asset-removed",
			actor: context.actor,
			target: { kind: "template", id: input.templateId },
			metadata: { name: input.name, version },
			request: context.request,
		},
		context.clock,
	);
	return version;
}

/** The assets as `data:` URLs by name; a file that is gone from storage is left out. */
export async function assetUrls(
	storage: Storage,
	assets: readonly {
		name: string;
		file: { storageKey: string; mime: string };
	}[],
): Promise<Record<string, string>> {
	const urls: Record<string, string> = {};
	for (const asset of assets) {
		try {
			const bytes = await readBytes(storage, asset.file.storageKey);
			urls[asset.name] =
				`data:${asset.file.mime};base64,${Buffer.from(bytes).toString("base64")}`;
		} catch (error) {
			if (!(error instanceof StorageNotFoundError)) throw error;
		}
	}
	return urls;
}

/**
 * The template a meeting type exports with, and its version number: the selected template's latest
 * version with its assets read from storage as `data:` URLs, or the default template (version 1).
 * A file that is gone from storage is left out.
 */
export async function resolveTemplate(
	database: Database,
	storage: Storage,
	typeId: string,
): Promise<{ template: PdfTemplate; version: number }> {
	const type = await database.query.meetingType.findFirst({
		columns: { templateId: true },
		where: { id: typeId },
	});
	if (type?.templateId == null) {
		return { template: DEFAULT_TEMPLATE, version: DEFAULT_TEMPLATE_VERSION };
	}
	const row = (await database.query.pdfTemplateVersion.findFirst({
		where: { templateId: type.templateId },
		orderBy: { version: "desc" },
		with: { assets: { with: { file: true } } },
	}))!;
	const assets = await assetUrls(storage, row.assets);
	return {
		template: {
			html: row.html,
			css: row.css,
			header: row.header,
			footer: row.footer,
			assets,
		},
		version: row.version,
	};
}
