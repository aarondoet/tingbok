import { error } from "@sveltejs/kit";
import { getRequestEvent } from "$app/server";

/**
 * The signed-in user, or a 401 response when nobody is signed in. Remote functions and routes
 * that need a user call it before reading or writing anything.
 */
export function requireUser(
	locals: App.Locals = getRequestEvent().locals,
): NonNullable<App.Locals["user"]> {
	if (!locals.user) error(401);
	return locals.user;
}
