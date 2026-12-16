/*
 * The text of an error an action answered with. A refused action answers with its reason: the server
 * sends the typed error `action-refused` with the message in the request's language. Any other failure
 * shows the generic text, so no server text is shown raw.
 */
import { m } from "./i18n.gen.js";

/** The error a remote call rejects with: its typed body, when the server sent one. */
type Rejection = { body?: { code?: unknown; message?: unknown } };

/** The text to show for an error an action answered with. */
export function errorText(error: unknown): string {
	const body = (error as Rejection | undefined)?.body;
	return body?.code === "action-refused" && typeof body.message === "string"
		? body.message
		: m.error_generic();
}
