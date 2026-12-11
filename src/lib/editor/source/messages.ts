/*
 * Text by message key. Diagnostics, expansion reasons and warnings carry a key and its inputs, and
 * the editor shows them in the reader's locale. An unknown key shows the key itself, so a missing
 * message is visible rather than silent.
 */
import { m } from "#lib/i18n/generated/messages.js";

/** The locale and the zone a message is shown in: the protocol's context, given by the server. */
export type MessageContext = { locale: string; timeZone: string };

type MessageFunction = (
	inputs: Record<string, unknown>,
	options: MessageContext,
) => string;

/** The text of a message key with its inputs, in the given locale and zone. */
export function messageText(
	key: string,
	context: MessageContext,
	inputs: Record<string, unknown> = {},
): string {
	const message = (m as unknown as Record<string, unknown>)[key];
	return typeof message === "function"
		? (message as MessageFunction)(inputs, context)
		: key;
}
