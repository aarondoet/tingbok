import { error, json } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { db } from "#lib/server/db/index.ts";
import { meetingTypeAccess } from "#lib/server/db/schema/index.ts";
import { invalidateTypeAccess } from "#lib/server/permissions/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?type=<id>&level=<level>&groups=<a,b>` replaces the groups of one access level of a
 * meeting type, in one transaction that invalidates the access lists on every instance.
 */
async function replace(url: URL) {
	const typeId = url.searchParams.get("type") ?? "";
	const level = url.searchParams.get("level") ?? "";
	const groups = (url.searchParams.get("groups") ?? "")
		.split(",")
		.filter((group) => group !== "");
	await db().transaction(async (tx) => {
		await tx
			.delete(meetingTypeAccess)
			.where(
				and(
					eq(meetingTypeAccess.typeId, typeId),
					eq(meetingTypeAccess.level, level as "internal"),
				),
			);
		if (groups.length > 0) {
			await tx.insert(meetingTypeAccess).values(
				groups.map((groupName) => ({
					typeId,
					level: level as "internal",
					groupName,
				})),
			);
		}
		await invalidateTypeAccess(tx);
	});
	return json({ marker: MARKER });
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `replace()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? replace(url) : error(404);
