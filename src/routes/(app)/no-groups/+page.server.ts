import { returnPath } from "#lib/server/auth/redirect.ts";
import type { PageServerLoad } from "./$types";

/**
 * The page a sign-in ends on when the identity provider sent no usable groups claim: where to go
 * on afterwards (`redirect`, same-site paths only).
 */
export const load: PageServerLoad = ({ url }) => ({
	redirect: returnPath(url.searchParams.get("redirect")),
});
