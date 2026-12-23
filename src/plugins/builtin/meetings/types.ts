/*
 * The public types of `builtin:meetings`: what other plugins read through `ctx.plugins.get("builtin:meetings")`.
 */

/** The server-side exports of `builtin:meetings`. */
export interface MeetingsExports {
	/**
	 * The online meeting URL of a protocol: the one of the meeting block that planned it, else the default of its
	 * type. Undefined when there is none. The URL is internal: the caller decides who may receive it.
	 */
	meetingUrlOf(protocolId: string): Promise<string | undefined>;
	/**
	 * Records that a resolution by circulation approved the minutes of a published protocol, with an optional
	 * reference (trimmed, at most 200 characters, else it throws; shown to editors, never on the badge). It replaces
	 * any other approval and its motion link. `approved` is false when the protocol is not published (or unknown).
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
