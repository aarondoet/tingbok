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
import { exportProtocolPdf, type ExportDeps } from "./export.ts";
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
