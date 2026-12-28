import type { declared } from "./actions.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"roadmap:poll": typeof declared;
	}
}
