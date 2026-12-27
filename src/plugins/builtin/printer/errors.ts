/* What the plugin's pages say when an action fails. */

/** The part of a rejected call the pages read: the typed error's code and the server's reason. */
interface Rejection {
	body?: { code?: unknown; message?: unknown };
}

/** The reason of a call the server refused (its own, or another plugin's), else `fallback`. */
export function errorText(error: unknown, fallback: string): string {
	const body = (error as Rejection | undefined)?.body;
	return body?.code === "action-refused" && typeof body.message === "string"
		? body.message
		: fallback;
}
