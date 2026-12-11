import { db } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import {
	readProtocolLayout,
	writeProtocolLayout,
} from "#lib/server/protocol-layout.ts";
import { remoteCommand, remoteQuery } from "#lib/server/remote-functions.ts";
import { SetProtocolLayout } from "./layout.schema.ts";

/**
 * The signed-in user's stored pane layout, or the default. Anyone may read it: it is the user's own
 * setting, and an anonymous visitor only gets the default.
 */
export const protocolLayout = remoteQuery(
	{
		noPermission:
			"reads the caller's own layout setting; an anonymous visitor gets the default",
	},
	(_input, { event }) => readProtocolLayout(db(), event.locals.user?.id),
);

/**
 * Stores the signed-in user's pane layout (the layout switcher). It changes only the caller's own row,
 * so it needs no permission; an anonymous visitor has no row to write and is refused.
 */
export const setProtocolLayout = remoteCommand(
	SetProtocolLayout,
	{
		noPermission:
			"writes only the caller's own layout row; an anonymous visitor is refused by the handler",
		write: true,
	},
	({ layout }, { event, tx }) => {
		const userId = event.locals.user?.id;
		if (userId === undefined) raise("unauthenticated");
		return writeProtocolLayout(tx, userId, layout);
	},
);
