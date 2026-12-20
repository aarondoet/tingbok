import { groupsOf } from "#lib/api-docs.ts";
import { apiDocument } from "#lib/server/api/instance.ts";
import type { PageServerLoad } from "./$types";

/** The operations of this instance, grouped by resource. The page is public: it lists the API, never data. */
export const load: PageServerLoad = () => ({ groups: groupsOf(apiDocument()) });
