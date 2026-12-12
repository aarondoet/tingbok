/*
 * The server's front-matter schemas: each meeting type's effective schema, cached on the bus. The
 * definition is read from the meeting type row; the claims of the enabled plugins come with the plugins'
 * front-matter keys (none is registered with a schema yet, so the claims are empty).
 */
import { cached } from "#lib/server/bus/index.ts";
import { db } from "#lib/server/db/index.ts";
import { createEffectiveSchemas, type EffectiveSchemas } from "./schemas.ts";

export { FRONT_MATTER_TOPIC } from "./schemas.ts";

let schemas: EffectiveSchemas | undefined;

/** The instance's effective schemas. The cache lives on the bus, so every instance drops the same entries. */
export function frontMatterSchemas(): EffectiveSchemas {
	schemas ??= createEffectiveSchemas({
		cached,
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
