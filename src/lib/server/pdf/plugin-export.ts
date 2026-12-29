/*
 * The PDF of a protocol for a plugin (`ctx.protocols.exportPdf`), and its page as HTML (`exportHtml`): the download route's resolution,
 * permissions and rendering, for whoever the plugin's code acts for. The system (a job) is not subject to
 * groups, and a visitor gets what an anonymous download gets.
 */
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import {
	exportProtocolHtml,
	exportProtocolPdf,
	type ExportDeps,
	type ExportRequest,
	storedExport,
} from "./export.ts";
import type { ExportVersion } from "./render.ts";

/** What the export needs, without the policy (the policy is loaded per call). */
export type PluginPdfDeps = Omit<ExportDeps, "policy"> & {
	loadPolicy: () => Promise<Policy>;
	/** A user's saved language, or `undefined` when the user has none (or no account). */
	userLocale: (userId: string) => Promise<string | undefined>;
};

export type PluginPdfOptions = {
	/** `public` (the default) or `internal`. */
	version?: ExportVersion;
	/** The block's `id`, for a block export (always public). */
	blockRef?: string;
	/** The language of the template's texts; by default the user's. */
	locale?: string;
};

/** The default locale of a user without a saved one, the same as the host's negotiation. */
export const DEFAULT_LOCALE = "en";

/** Runs an export of the download route for a plugin: the same request, for `actor` in the language of the user. */
async function exportFor<T>(
	deps: PluginPdfDeps,
	protocolId: string,
	{ version, blockRef, locale }: PluginPdfOptions,
	actor: Actor,
	run: (deps: ExportDeps, request: ExportRequest) => Promise<T | undefined>,
): Promise<T | undefined> {
	const row = await deps.database.query.protocol.findFirst({
		columns: { slug: true },
		where: { id: protocolId },
	});
	if (row === undefined) return undefined;
	const language =
		locale ??
		(actor.kind === "user" ? await deps.userLocale(actor.id) : undefined);
	return run(
		{ ...deps, policy: await deps.loadPolicy() },
		{
			slug: row.slug,
			actor,
			version: version ?? null,
			blockRef,
			locale: language ?? DEFAULT_LOCALE,
		},
	);
}

/**
 * The PDF the options name, or `undefined` when the protocol (or the block) does not exist. A reader
 * without the permission gets the export's own error (403, or 401 for an anonymous actor).
 */
export async function pluginPdf(
	deps: PluginPdfDeps,
	protocolId: string,
	options: PluginPdfOptions,
	actor: Actor,
): Promise<
	{ bytes: Uint8Array; filename: string; stored: boolean } | undefined
> {
	const file = await exportFor(
		deps,
		protocolId,
		options,
		actor,
		exportProtocolPdf,
	);
	return (
		file && {
			bytes: file.bytes,
			filename: file.filename,
			// Only a file that was rendered now names its template.
			stored: file.templateVersion === undefined,
		}
	);
}

/** The page of that PDF as HTML (`ctx.protocols.exportHtml`), under the same rules. */
export function pluginHtml(
	deps: PluginPdfDeps,
	protocolId: string,
	options: PluginPdfOptions,
	actor: Actor,
): Promise<{ html: string; filename: string } | undefined> {
	return exportFor(deps, protocolId, options, actor, exportProtocolHtml);
}

/**
 * A stored export a plugin added at publish (`ctx.protocols.readStoredExport`): the file of `kind` of a
 * published protocol, for an actor who may read it. Stored extras are public. A plugin reads only kinds of
 * its own (`<plugin id>/…`). `undefined` when there is none; a reader without the permission gets the
 * export's own error.
 */
export async function pluginStoredExport(
	deps: PluginPdfDeps,
	pluginId: string,
	input: { protocolId: string; kind: string },
	actor: Actor,
): Promise<{ bytes: Uint8Array; filename: string } | undefined> {
	if (!input.kind.startsWith(`${pluginId}/`)) return undefined;
	const row = await deps.database.query.protocol.findFirst({
		columns: { id: true, slug: true, typeId: true, status: true },
		where: { id: input.protocolId },
	});
	if (row === undefined || row.status !== "published") return undefined;
	const policy = await deps.loadPolicy();
	const ref = {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: true,
	};
	if (!policy.can(actor, "core:protocol.read", ref)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	const bytes = await storedExport(deps, row.id, "public", input.kind);
	// The kind ends with what names the file, such as the ID after the colon.
	const name = input.kind.slice(input.kind.lastIndexOf(":") + 1);
	return bytes === undefined
		? undefined
		: { bytes, filename: `${row.slug}-${name}.pdf` };
}
