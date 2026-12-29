/* The actions of the plugin: what the client sends and gets. A secret goes in only and never comes out. */
import * as v from "valibot";
import {
	ADDRESS_MAX,
	CORRECTIONS,
	KINDS,
	MOMENTS,
	NAME_MAX,
	PATTERN_MAX,
	SECRET_MAX,
	STATES,
	TAGS_MAX,
	TARGETS_MAX,
	VERSIONS,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));

/** Why a target was not saved. */
export const TARGET_PROBLEMS = [
	"name",
	"name-taken",
	"address",
	"secret",
	"pattern",
	"gone",
	"too-many",
] as const;

const choice = v.object({ id: v.string(), name: v.string() });

const fields = {
	kind: v.picklist(KINDS),
	version: v.picklist(VERSIONS),
	correction: v.picklist(CORRECTIONS),
};

const subscription = v.object({
	target: id,
	moment: v.picklist(MOMENTS),
});

export const declared = {
	/** The targets as the administrators see them, each with how many files wait or failed. */
	targets: {
		input: v.object({}),
		output: v.array(
			v.object({
				id: v.string(),
				name: v.string(),
				address: v.string(),
				login: v.string(),
				folder: v.string(),
				file: v.string(),
				tags: v.array(v.string()),
				correspondent: v.string(),
				documentType: v.string(),
				...fields,
				waiting: v.number(),
				failed: v.number(),
			}),
		),
	},
	saveTarget: {
		input: v.object({
			/** Absent for a new target. */
			id: v.optional(id),
			name: text(NAME_MAX),
			address: text(ADDRESS_MAX),
			login: text(NAME_MAX),
			/** Empty keeps the stored one. */
			secret: text(SECRET_MAX),
			folder: text(PATTERN_MAX),
			file: text(PATTERN_MAX),
			tags: v.pipe(v.array(text(NAME_MAX)), v.maxLength(TAGS_MAX)),
			correspondent: text(NAME_MAX),
			documentType: text(NAME_MAX),
			...fields,
		}),
		output: v.object({ problem: v.optional(v.picklist(TARGET_PROBLEMS)) }),
	},
	removeTarget: {
		input: v.object({ id }),
		output: v.object({ removed: v.boolean() }),
	},
	/** Asks the service whether the address and the login work. `problem` is a code. */
	testTarget: {
		input: v.object({ id }),
		output: v.object({ problem: v.optional(v.string()) }),
	},
	/** What waits or failed, the newest first. */
	unsent: {
		input: v.object({}),
		output: v.array(
			v.object({
				id: v.string(),
				target: v.string(),
				/** Absent when the protocol is gone. */
				protocol: v.optional(
					v.object({ slug: v.string(), type: v.string(), date: v.string() }),
				),
				state: v.picklist(STATES),
				attempts: v.number(),
				lastError: v.nullable(v.string()),
				createdAt: v.string(),
			}),
		),
	},
	/** Tries all failed files of a target again. */
	retry: {
		input: v.object({ id }),
		output: v.object({ queued: v.number() }),
	},
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			choices: v.array(
				v.object({ ...choice.entries, version: fields.version }),
			),
			/** What the plugins that run can tell. */
			moments: v.array(v.picklist(MOMENTS)),
			targets: v.array(subscription),
			/** How many published protocols are not in every target yet. */
			missing: v.number(),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			targets: v.pipe(v.array(subscription), v.maxLength(TARGETS_MAX)),
		}),
		output: v.object({
			/** False when a target is gone or stands there twice. */
			saved: v.boolean(),
			missing: v.number(),
		}),
	},
	/** Sends the published protocols of a meeting type that are not in every target yet. */
	sendEarlier: {
		input: v.object({ typeId: v.string() }),
		output: v.object({ missing: v.number() }),
	},
	/** The archive of one protocol, for its editors. */
	panel: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			targets: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					moment: v.picklist(MOMENTS),
					/** Whether the moment has come. */
					isReached: v.boolean(),
					/** Absent when the published file was never sent. */
					state: v.optional(v.picklist(STATES)),
					/** Wall-clock time at which it arrived. */
					sentAt: v.optional(v.string()),
					lastError: v.optional(v.string()),
				}),
			),
		}),
	},
	/** Sends a protocol to the targets of its meeting type, also one that is there already. */
	send: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({ queued: v.number() }),
	},
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:archive": typeof declared;
	}
}
