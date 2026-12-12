import { error, json } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import { CORE_REGISTRY } from "#lib/editor/bridge/schema.ts";
import { bus } from "#lib/server/bus/index.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { meetingType } from "#lib/server/db/schema/meeting-types.ts";
import {
	FRONT_MATTER_TOPIC,
	frontMatterSchemas,
} from "#lib/server/front-matter/index.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { FieldDef } from "#lib/syntax/frontmatter.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?op=create&short=S` adds a meeting type with no fields. `?op=fields&short=S&fields=[…]`
 * stores the type's fields and publishes the front-matter topic in the same transaction, as the
 * meeting type admin does. `?op=lint&short=S&text=…` lints a text against the type's schema through the
 * instance's cache and answers the rule IDs. The multi-instance test uses them to see the cache across
 * instances.
 */
async function handle(url: URL) {
	const op = url.searchParams.get("op");
	const short = url.searchParams.get("short") ?? "";
	switch (op) {
		case "create":
			await db()
				.insert(meetingType)
				.values({ name: `Test ${short}`, shortName: short, fields: [] });
			return json({ ok: true, marker: MARKER });
		case "fields": {
			const fields = JSON.parse(
				url.searchParams.get("fields") ?? "[]",
			) as FieldDef[];
			await transaction(async (tx) => {
				await tx
					.update(meetingType)
					.set({ fields })
					.where(eq(meetingType.shortName, short));
				await bus().publish(tx, "cache", FRONT_MATTER_TOPIC);
			});
			return json({ ok: true, marker: MARKER });
		}
		case "lint": {
			const text = url.searchParams.get("text") ?? "";
			const schema = await frontMatterSchemas().schemaFor(short);
			const diagnostics = lintRoot(
				parse(text, CORE_REGISTRY.parseOptions),
				text,
				{
					registry: CORE_REGISTRY,
					context: {
						locale: "en",
						timeZone: "UTC",
						directory: [],
						attendees: [],
						earlierOccurrences: [],
						attachments: [],
					},
					schema,
				},
			);
			return json({
				ruleIds: diagnostics.map((diagnostic) => diagnostic.ruleId),
				marker: MARKER,
			});
		}
		default:
			return error(400, "Unknown op");
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
