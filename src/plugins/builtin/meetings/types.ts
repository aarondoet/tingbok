/*
 * The public types of `builtin:meetings`: what other plugins read through `ctx.plugins.get("builtin:meetings")`.
 */

import type { HookSpec } from "@tingbok/plugin-sdk";

/** The server-side exports of `builtin:meetings`. */
export interface MeetingsExports {
	/**
	 * The online meeting URL of a protocol: the one of the meeting block that planned it, else the one another
	 * plugin supplies (`builtin:meetings/meeting.url`), else the default of its type. Undefined when there is
	 * none, and for whoever may not read the internal parts of the protocol.
	 */
	meetingUrlOf(protocolId: string): Promise<string | undefined>;
	/**
	 * Records that a resolution by circulation approved the minutes of a published protocol, with an optional
	 * reference (trimmed, at most 200 characters, else it throws; shown to editors, never on the badge). It replaces
	 * any other approval and its motion link. Refused to whoever may not edit the protocol. `approved` is false when the protocol is not published (or unknown).
	 */
	approveByCirculation(
		protocolId: string,
		reference?: string,
	): Promise<{ approved: boolean }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:meetings": MeetingsExports;
	}
	interface PluginHookPoints {
		/**
		 * Supplies the online meeting URL of a protocol whose meeting block names none; it goes before the default of
		 * the meeting type. Asked each time the URL is shown or sent, so a handler answers from its own data and never
		 * waits for another server. The URL is an `https` one without credentials, or one of this site, of at most
		 * 2000 characters; any other is ignored. The same URL goes to every reader of the internal parts, to the
		 * calendar events and to the invitations, so it must not be personal.
		 */
		"builtin:meetings/meeting.url": HookSpec<
			{ protocolId: string; typeId: string },
			"resolve",
			string
		>;
	}
	interface PluginEvents {
		/**
		 * The approval of a protocol's minutes changed: `approved` (with `date`, `YYYY-MM-DD`, and the approving
		 * protocol when known), `circulation`, `stale` (republished with another text since) or `unapproved`.
		 */
		"builtin:meetings/protocol.approval-changed": {
			protocolId: string;
			state: "approved" | "circulation" | "stale" | "unapproved";
			date?: string;
			approvingProtocolId?: string;
		};
	}
}
