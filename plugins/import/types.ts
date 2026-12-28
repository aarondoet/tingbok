import type { declared } from "./actions.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:import": typeof declared;
	}
	interface PluginEvents {
		/** A protocol came in from a file, with its text and its attachments, and has its state. */
		"tingbok:import/protocol.imported": { protocolId: string };
	}
}
