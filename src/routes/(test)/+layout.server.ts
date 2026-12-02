import { error } from "@sveltejs/kit";

/** Test-only pages exist only in development and in e2e builds (`TINGBOK_TEST_ROUTES=1`). */
export const load = () => {
	if (!__TEST_ROUTES__) error(404);
};
