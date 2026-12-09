import { error } from "@sveltejs/kit";
import { form } from "$app/server";
import {
	auditAccessListsChanged,
	type AccessLists,
} from "#lib/server/audit/core.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { meetingType } from "#lib/server/db/schema/meeting-types.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { SeedAccessList } from "./seed.schema.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: records an access-list change of a new meeting type, through the helper that the
 * meeting type admin will call (P6-3). Requires `core:meeting-type.admin`, like the real change.
 * Only development and e2e builds have it.
 */
export const seedAccessListChange = __TEST_ROUTES__
	? remoteForm(
			SeedAccessList,
			{ permission: "core:meeting-type.admin", write: true },
			async (_input, { event, tx }) => {
				const { user } = event.locals;
				const suffix = crypto.randomUUID().slice(0, 8);
				const [type] = await tx
					.insert(meetingType)
					.values({ name: `Type ${suffix}`, shortName: `t${suffix}` })
					.returning({ id: meetingType.id });
				const before: AccessLists = {
					public: [],
					internal: [],
					editorial: [],
					manage: [],
				};
				const after: AccessLists = {
					...before,
					public: ["member"],
					manage: ["chair"],
				};
				await auditAccessListsChanged(tx, {
					actor: { kind: "user", id: user!.id },
					typeId: type!.id,
					before,
					after,
					request: auditRequestOf(event),
				});
				return { marker: MARKER, typeId: type!.id };
			},
		)
	: form(SeedAccessList, () => error(404));
