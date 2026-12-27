/* The actions of the plugin: what the client sends and gets. */
import * as v from "valibot";
import { CREDENTIAL_MAX, PROVIDER_MAX } from "./manifest.ts";
import { URL_MAX } from "./servers.ts";
import { PROBLEMS } from "./type-settings.ts";

const text = v.pipe(v.string(), v.trim());

export const declared = {
	// The room of a meeting, for the panel beside its protocol and for the join page.
	status: {
		input: v.object({ protocol: v.string() }),
		output: v.variant("state", [
			/** No online meeting of this plugin, or none for this reader. */
			v.object({ state: v.literal("none") }),
			v.object({
				state: v.literal("early"),
				room: v.string(),
				slug: v.string(),
				/** The wall-clock time the room opens, in the zone of the meeting. */
				opensAt: v.string(),
				opensInSeconds: v.number(),
			}),
			v.object({
				state: v.literal("open"),
				room: v.string(),
				slug: v.string(),
				joinUrl: v.string(),
			}),
			v.object({
				state: v.literal("ended"),
				room: v.string(),
				slug: v.string(),
			}),
		]),
	},
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			provider: v.string(),
			/** What other plugins offer, to choose from. */
			services: v.array(v.object({ key: v.string(), label: v.string() })),
			openMinutes: v.number(),
			jitsiUrl: v.string(),
			jitsiAppId: v.string(),
			/** A secret itself never leaves the server. */
			jitsiSecretStored: v.boolean(),
			bbbUrl: v.string(),
			bbbSecretStored: v.boolean(),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			provider: v.pipe(v.string(), v.maxLength(PROVIDER_MAX)),
			openMinutes: v.number(),
			jitsiUrl: v.pipe(text, v.maxLength(URL_MAX)),
			jitsiAppId: v.pipe(text, v.maxLength(CREDENTIAL_MAX)),
			jitsiSecret: v.pipe(text, v.maxLength(CREDENTIAL_MAX)),
			bbbUrl: v.pipe(text, v.maxLength(URL_MAX)),
			bbbSecret: v.pipe(text, v.maxLength(CREDENTIAL_MAX)),
		}),
		output: v.object({ problem: v.optional(v.picklist(PROBLEMS)) }),
	},
};

/** The room of a meeting as its reader may use it. */
export type RoomAnswer = v.InferOutput<typeof declared.status.output>;

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:online-meetings": typeof declared;
	}
}
