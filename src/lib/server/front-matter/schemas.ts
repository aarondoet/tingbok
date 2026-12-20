/*
 * The effective front-matter schema of each meeting type, cached on the bus. The compiled schema
 * depends on the meeting type's declared fields and on the plugins that are enabled, so every write
 * that changes either publishes `FRONT_MATTER_TOPIC` in its transaction (the `cache` channel), and
 * every instance drops the entries when it arrives. The cache's time to live is the safety net
 * (no process-local state that another instance could change).
 */
import type { GenericSchema } from "valibot";
import {
	claimsBeyondDeclared,
	effectiveSchema,
	type MeetingTypeDefinition,
	type PluginClaim,
} from "#lib/syntax/frontmatter.ts";

/** The `cache` topic that drops every compiled front-matter schema. */
export const FRONT_MATTER_TOPIC = "front-matter";

/** What the schema of one meeting type is compiled from. */
export interface SchemaSource {
	readonly type: MeetingTypeDefinition;
	readonly claims: readonly PluginClaim[];
}

/** The bus cache's `cached` function: the value for a key, loaded once while it lives. */
export type CachedFunction = <T>(
	key: string,
	loader: () => Promise<T>,
	options: { invalidatedBy: string },
) => Promise<T>;

export interface EffectiveSchemas {
	/** The compiled schema of a meeting type, by its short name. Rejects when it cannot be compiled. */
	schemaFor(short: string): Promise<GenericSchema>;
}

export interface EffectiveSchemasOptions {
	/** The instance's bus cache (`cached` from the bus module). */
	readonly cached: CachedFunction;
	/** Reads a meeting type's definition and the enabled plugins' claims from the database. */
	readonly load: (short: string) => Promise<SchemaSource>;
	/**
	 * The claims of the plugins that run on this instance, added to the loaded ones. The cache key names
	 * their plugins, so an instance whose enablement is newer than its cache never reads a schema that
	 * another set of plugins compiled.
	 */
	readonly running: () => readonly PluginClaim[];
}

export function createEffectiveSchemas({
	cached,
	load,
	running,
}: EffectiveSchemasOptions): EffectiveSchemas {
	return {
		schemaFor: (short) => {
			const extra = running();
			const plugins = extra.map((claim) => claim.pluginId).join(",");
			return cached(
				`front-matter:${short}:${plugins}`,
				async () => {
					const { type, claims } = await load(short);
					return effectiveSchema(type, [
						...claims,
						...claimsBeyondDeclared(extra, type),
					]);
				},
				{ invalidatedBy: FRONT_MATTER_TOPIC },
			);
		},
	};
}
