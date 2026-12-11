import { error, json } from "@sveltejs/kit";
import { randomUUID } from "node:crypto";
import { db } from "#lib/server/db/index.ts";
import {
	meetingType,
	meetingTypeAccess,
	protocol,
} from "#lib/server/db/schema/index.ts";
import { invalidateTypeAccess } from "#lib/server/permissions/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?group=<name>` creates a meeting type and a planned protocol of it, gives the group the
 * editorial and internal levels of the type, and answers the protocol's id and slug. `?reader=<name>`
 * gives another group the internal level only. Its own type, so no other
 * test shares its access lists.
 */
async function create(url: URL) {
	const group = url.searchParams.get("group") ?? "";
	const reader = url.searchParams.get("reader") ?? "";
	const suffix = randomUUID().slice(0, 8);
	const slug = `e${suffix}-2026-12-11`;
	const id = await db().transaction(async (tx) => {
		const [type] = await tx
			.insert(meetingType)
			.values({ name: `Editor ${suffix}`, shortName: `e${suffix}` })
			.returning({ id: meetingType.id });
		const [row] = await tx
			.insert(protocol)
			.values({ slug, typeId: type!.id })
			.returning({ id: protocol.id });
		if (group !== "") {
			await tx.insert(meetingTypeAccess).values(
				(["editorial", "internal"] as const).map((level) => ({
					typeId: type!.id,
					level,
					groupName: group,
				})),
			);
		}
		if (reader !== "") {
			await tx
				.insert(meetingTypeAccess)
				.values({ typeId: type!.id, level: "internal", groupName: reader });
		}
		await invalidateTypeAccess(tx);
		return row!.id;
	});
	return json({ id, slug, marker: MARKER });
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `create()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? create(url) : error(404);
