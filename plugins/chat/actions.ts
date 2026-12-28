/* The actions of the plugin: what the client sends and gets. An address goes in only and never comes out. */
import { rulePreview } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	ADDRESS_MAX,
	CHANNELS_MAX,
	EVENTS,
	KINDS,
	NAME_MAX,
	STATES,
	TAG_MAX,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));

/** Why a channel was not saved. */
export const CHANNEL_PROBLEMS = [
	"name",
	"name-taken",
	"address",
	"locale",
	"gone",
	"too-many",
] as const;

const choice = v.object({ id: v.string(), name: v.string() });

const subscription = v.object({
	channel: id,
	events: v.array(v.picklist(EVENTS)),
});

export const declared = {
	/** The channels as the administrators see them, and the languages one can have. */
	channels: {
		input: v.object({}),
		output: v.object({
			channels: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					kind: v.picklist(KINDS),
					tag: v.string(),
					locale: v.string(),
				}),
			),
			languages: v.array(v.string()),
		}),
	},
	saveChannel: {
		input: v.object({
			/** Absent for a new channel. */
			id: v.optional(id),
			name: text(NAME_MAX),
			kind: v.picklist(KINDS),
			/** Empty keeps the stored one. */
			address: text(ADDRESS_MAX),
			tag: text(TAG_MAX),
			locale: text(100),
		}),
		output: v.object({ problem: v.optional(v.picklist(CHANNEL_PROBLEMS)) }),
	},
	removeChannel: {
		input: v.object({ id }),
		output: v.object({ removed: v.boolean() }),
	},
	/** Posts a test message to a channel. */
	testChannel: {
		input: v.object({ id }),
		output: v.object({ queued: v.boolean() }),
	},
	messages: {
		input: v.object({}),
		output: v.array(
			v.object({
				id: v.string(),
				channel: v.string(),
				occasion: v.picklist([...EVENTS, "rule", "test"]),
				state: v.picklist(STATES),
				attempts: v.number(),
				lastError: v.nullable(v.string()),
				createdAt: v.string(),
			}),
		),
	},
	sendAgain: {
		input: v.object({ id }),
		output: v.object({ queued: v.boolean() }),
	},
	/** The names of the channels, for those who manage a meeting type. */
	choices: { input: v.object({}), output: v.array(choice) },
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			choices: v.array(choice),
			/** What the plugins that run can report. */
			events: v.array(v.picklist(EVENTS)),
			channels: v.array(subscription),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			channels: v.pipe(v.array(subscription), v.maxLength(CHANNELS_MAX)),
		}),
		/** False when a channel is gone or stands there twice. */
		output: v.object({ saved: v.boolean() }),
	},
	previewRule: rulePreview,
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:chat": typeof declared;
	}
}
