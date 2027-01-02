import { messageByKey } from "@tingbok/plugin-sdk/i18n";

/**
 * The text of a stored label, which is a message key, for the reader of the current request. Only the server
 * calls it: a page has loaded the messages that its own code uses, and not those of the plugins whose kinds are
 * indexed. A key without a message reads as itself: that of a kind that is no longer registered.
 */
export function textOf(key: string): string {
	const found = messageByKey(key);
	return found === undefined ? key : (found as unknown as () => string)();
}
