/*
 * The server's front-matter schemas: each meeting type's effective schema, cached on the bus. The
 * definition is read from the meeting type row; the claims are the front-matter keys that the plugins
 * running on this instance declare in their manifests.
 */
import { cached } from "#lib/server/bus/index.ts";
import { db } from "#lib/server/db/index.ts";
import { bundled } from "#lib/plugin-runtime/bundled.ts";
import { frontMatterClaimsOf } from "#lib/plugin-runtime/front-matter-claims.ts";
import { activePluginIds } from "#lib/plugin-runtime/instance.ts";
import { createEffectiveSchemas, type EffectiveSchemas } from "./schemas.ts";

export { FRONT_MATTER_TOPIC } from "./schemas.ts";

/** The front-matter claims of the plugins that run on this instance. */
export function runningClaims() {
	return frontMatterClaimsOf(activePluginIds(), bundled);
}

let schemas: EffectiveSchemas | undefined;

/** The instance's effective schemas. The cache lives on the bus, so every instance drops the same entries. */
export function frontMatterSchemas(): EffectiveSchemas {
	schemas ??= createEffectiveSchemas({
		cached,
		running: () => runningClaims(),
		load: async (short) => {
			const row = await db().query.meetingType.findFirst({
				columns: { shortName: true, fields: true },
				where: { shortName: short },
			});
			if (row === undefined) {
				throw new Error(`No meeting type with the short name ${short}`);
			}
			return {
				type: { short: row.shortName, fields: row.fields },
				claims: [],
			};
		},
	});
	return schemas;
}
