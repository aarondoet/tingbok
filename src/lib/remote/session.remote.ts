import {
	endOtherSessions as endOthers,
	listSessions,
} from "#lib/server/auth/sessions.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db } from "#lib/server/db/index.ts";
import { remoteForm, remoteQuery } from "#lib/server/remote-functions.ts";
import { EndOtherSessions } from "./session.schema.ts";

/**
 * The signed-in user's active sessions, the current one first (`core:session.manage`: every
 * signed-in user, for their own sessions only).
 */
export const sessions = remoteQuery(
	{ permission: "core:session.manage" },
	(_input, { event }) => {
		const { user, session } = event.locals;
		return listSessions(db(), user!.id, session!.id);
	},
);

/**
 * Signs the user out on every other browser and keeps the current session. Works as a plain form
 * post without JavaScript.
 */
export const endOtherSessions = remoteForm(
	EndOtherSessions,
	{ permission: "core:session.manage", write: true },
	(_input, { event, tx }) => {
		const { user, session } = event.locals;
		return endOthers(tx, user!.id, session!.id, auditRequestOf(event));
	},
);
