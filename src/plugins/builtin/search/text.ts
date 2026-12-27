import { messageByKey } from "@tingbok/plugin-sdk/i18n";

/** A stored label is a message key; it reads as text where its message is loaded. */
export function textOf(key: string): string {
	const found = messageByKey(key);
	return found === undefined ? key : (found as unknown as () => string)();
}
