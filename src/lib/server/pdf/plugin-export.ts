/*
 * The PDF of a protocol for a plugin (`ctx.protocols.exportPdf`): the download route's resolution,
 * permissions and rendering, for the actor the plugin names. A user actor is checked with its
 * current groups; a system actor (a job) is not subject to groups; an anonymous actor gets what an
 * anonymous download gets. A token is refused: a plugin acts for the person who asked.
 */
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import type { ProtocolAccessDeps } from "../protocol-access/index.ts";
import { exportProtocolPdf, type ExportDeps, storedExport } from "./export.ts";
import type { ExportVersion } from "./render.ts";

/** The actor a plugin names: the kinds of `ServerContext`'s actions, without tokens. */
export type PluginPdfActor = {
	kind: "user" | "system" | "anonymous" | "token";
	id?: string;
};

/** What the export needs, without the policy (the policy is loaded per call). */
export type PluginPdfDeps = Omit<ExportDeps, "policy"> & {
	access: ProtocolAccessDeps;
	loadPolicy: () => Promise<Policy>;
	/** A user's saved language, or `undefined` when the user has none (or no account). */
	userLocale: (userId: string) => Promise<string | undefined>;
};

export type PluginPdfOptions = {
	/** `public` (the default) or `internal`. */
	version?: ExportVersion;
	/** The block's `id`, for a block export (always public). */
	blockRef?: string;
};

/** The default locale of a user without a saved one, the same as the host's negotiation. */
const DEFAULT_LOCALE = "en";

/** The actor the export checks, from the one the plugin named. */
async function resolveActor(
	deps: PluginPdfDeps,
	actor: PluginPdfActor,
): Promise<Actor> {
	if (actor.kind === "anonymous") return { kind: "anonymous" };
	if (actor.kind === "system") return { kind: "system" };
	if (actor.kind === "user" && actor.id !== undefined) {
		const current = await deps.access.groups.current(actor.id);
		if (current.kind === "groups") {
			return { kind: "user", id: actor.id, groups: current.groups };
		}
	}
	return raise("forbidden");
}

/**
 * The PDF the options name, or `undefined` when the protocol (or the block) does not exist. A reader
 * without the permission gets the export's own error (403, or 401 for an anonymous actor).
 */
export async function pluginPdf(
	deps: PluginPdfDeps,
	protocolId: string,
	options: PluginPdfOptions,
	actor: PluginPdfActor,
): Promise<{ bytes: Uint8Array; filename: string } | undefined> {
	const resolved = await resolveActor(deps, actor);
	const row = await deps.database.query.protocol.findFirst({
		columns: { slug: true },
		where: { id: protocolId },
	});
	if (row === undefined) return undefined;
	const locale =
		actor.kind === "user" && actor.id !== undefined
			? await deps.userLocale(actor.id)
			: undefined;
	const file = await exportProtocolPdf(
		{ ...deps, policy: await deps.loadPolicy() },
		{
			slug: row.slug,
			actor: resolved,
			version: options.version ?? null,
			blockRef: options.blockRef,
			locale: locale ?? DEFAULT_LOCALE,
		},
	);
	return file === undefined
		? undefined
		: { bytes: file.bytes, filename: file.filename };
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
	input: { protocolId: string; kind: string; actor: PluginPdfActor },
): Promise<{ bytes: Uint8Array; filename: string } | undefined> {
	if (!input.kind.startsWith(`${pluginId}/`)) return undefined;
	const resolved = await resolveActor(deps, input.actor);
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
	if (!policy.can(resolved, "core:protocol.read", ref)) {
		raise(resolved.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	const bytes = await storedExport(deps, row.id, "public", input.kind);
	// The kind ends with what names the file, such as the ID after the colon.
	const name = input.kind.slice(input.kind.lastIndexOf(":") + 1);
	return bytes === undefined
		? undefined
		: { bytes, filename: `${row.slug}-${name}.pdf` };
}
