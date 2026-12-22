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
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:meetings": MeetingsExports;
	}
}
