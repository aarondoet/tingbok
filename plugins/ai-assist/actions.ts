/* The actions the plugin declares: the client and the server take their names and schemas from here. */
import * as v from "valibot";
import {
	ADDRESS_MAX,
	INSTRUCTIONS_MAX,
	MODEL_MAX,
	NAME_MAX,
	PART_TYPES,
	PARTS_MAX,
	PIECES_MAX,
	SECRET_MAX,
	SOURCES,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const text = (length: number) =>
	v.pipe(v.string(), v.trim(), v.maxLength(length));
const natural = v.pipe(v.number(), v.integer(), v.minValue(0));
const anchor = v.pipe(v.string(), v.minLength(1), v.maxLength(1000));
const hash = v.pipe(v.string(), v.maxLength(64));
const nothing = v.object({});

export const SERVICE_PROBLEMS = [
	"name",
	"name-taken",
	"address",
	"secret",
	"model",
	"gone",
	"too-many",
] as const;

/** Why a recording or a suggestion is refused. `notice` asks to confirm the notice, which is new or has changed. */
export const USE_PROBLEMS = [
	"not-allowed",
	"notice",
	"published",
	"limit",
	"too-many",
	"item",
	"empty",
] as const;
export type UseProblem = (typeof USE_PROBLEMS)[number];
const useProblem = v.optional(v.picklist(USE_PROBLEMS));

export const declared = {
	services: {
		input: nothing,
		output: v.array(
			v.object({
				id: v.string(),
				name: v.string(),
				address: v.string(),
				hasSecret: v.boolean(),
				textModel: v.string(),
				speechModel: v.string(),
				allowsInternal: v.boolean(),
			}),
		),
	},
	saveService: {
		input: v.object({
			/** Absent for a new service. */
			id: v.optional(id),
			name: text(NAME_MAX),
			address: text(ADDRESS_MAX),
			/** Empty keeps the stored key, as long as the address stays the same. */
			secret: text(SECRET_MAX),
			/** Forgets the stored key. */
			dropSecret: v.boolean(),
			textModel: text(MODEL_MAX),
			speechModel: text(MODEL_MAX),
			allowsInternal: v.boolean(),
		}),
		output: v.object({ problem: v.optional(v.picklist(SERVICE_PROBLEMS)) }),
	},
	removeService: {
		input: v.object({ id }),
		output: v.object({ removed: v.boolean() }),
	},
	/** Asks each model for something small. `problem` is a code. */
	testService: {
		input: v.object({ id }),
		output: v.object({ problem: v.optional(v.string()) }),
	},
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			/** Whether the administrators have written the notice. */
			hasNotice: v.boolean(),
			services: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					writes: v.boolean(),
					hears: v.boolean(),
					allowsInternal: v.boolean(),
				}),
			),
			textService: v.string(),
			textInternal: v.boolean(),
			speechService: v.string(),
			instructions: v.string(),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			textService: v.union([v.literal(""), id]),
			textInternal: v.boolean(),
			speechService: v.union([v.literal(""), id]),
			instructions: text(INSTRUCTIONS_MAX),
		}),
		/** Not saved when a service is gone or does not take what it is chosen for. */
		output: v.object({ saved: v.boolean() }),
	},
	/** Everything about one protocol, for its editors. */
	panel: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			/** What the meeting type allows. */
			writes: v.boolean(),
			writesInternal: v.boolean(),
			hears: v.boolean(),
			notice: v.object({ text: v.string(), hash: v.string() }),
			recordings: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					/** The parts that the browser still has to send. */
					missing: v.array(v.number()),
					parts: v.number(),
					heard: v.number(),
					/** The parts that no service could hear, with the last reason. */
					failed: v.optional(v.string()),
					/** Whether the model still looks for the agenda items, or could not. */
					assigning: v.optional(v.picklist(["waiting", "failed"])),
				}),
			),
			passages: v.array(
				v.object({
					id: v.string(),
					recordingId: v.string(),
					at: v.number(),
					text: v.string(),
				}),
			),
			items: v.array(
				v.object({
					anchor: v.string(),
					title: v.string(),
					internal: v.boolean(),
					/** The passage at which it begins. */
					start: v.optional(v.string()),
					suggestion: v.optional(
						v.object({
							id: v.string(),
							source: v.picklist(SOURCES),
							state: v.picklist(["writing", "ready", "failed"]),
							text: v.string(),
							lastError: v.optional(v.string()),
						}),
					),
				}),
			),
		}),
	},
	/** Says that the caller has read the notice with this hash. */
	confirmNotice: {
		input: v.object({ protocolId: v.string(), notice: hash }),
		output: v.object({ problem: useProblem }),
	},
	/** Starts an upload, or goes on with one of the same file. */
	startRecording: {
		input: v.object({
			protocolId: v.string(),
			name: v.pipe(v.string(), v.maxLength(255)),
			size: natural,
			seconds: v.pipe(natural, v.minValue(1)),
			/** The hash of the notice that was shown. */
			notice: hash,
			/** Whoever uploads confirms that everybody present agreed to the recording and to its use. */
			everybodyAgreed: v.literal(true),
		}),
		output: v.object({
			problem: useProblem,
			id: v.optional(v.string()),
			/** The parts to send. */
			missing: v.optional(v.array(v.number())),
		}),
	},
	/** Says that all pieces of a part are there. Without them, the part has to be sent again. */
	finishPart: {
		input: v.object({
			protocolId: v.string(),
			recordingId: id,
			part: v.pipe(natural, v.maxValue(PARTS_MAX - 1)),
			pieces: v.pipe(natural, v.minValue(1), v.maxValue(PIECES_MAX)),
			type: v.picklist(PART_TYPES),
		}),
		output: v.object({ finished: v.boolean() }),
	},
	removeRecording: {
		input: v.object({ protocolId: v.string(), recordingId: id }),
		output: v.object({ removed: v.boolean() }),
	},
	/** Tries again what failed: the parts of a recording and its assignment, or a suggestion. */
	retry: {
		input: v.object({ protocolId: v.string(), id }),
		output: v.object({ queued: v.number() }),
	},
	/** Moves the passage at which an item begins; without one it does not appear in the recordings. */
	setStart: {
		input: v.object({
			protocolId: v.string(),
			anchor,
			passage: v.nullable(v.pipe(v.string(), v.maxLength(100))),
		}),
		output: v.object({ saved: v.boolean() }),
	},
	/** Asks for a text for an agenda item, from its passages or else from its notes. */
	suggest: {
		input: v.object({ protocolId: v.string(), anchor }),
		output: v.object({ problem: useProblem }),
	},
	/** Puts a suggestion into the protocol, as a block that somebody has to check. */
	accept: {
		input: v.object({ protocolId: v.string(), id }),
		output: v.object({ problem: v.optional(v.picklist(["gone", "item"])) }),
	},
	discard: {
		input: v.object({ protocolId: v.string(), id }),
		output: v.object({ discarded: v.boolean() }),
	},
	/** Turns a block that somebody has read into normal text. */
	check: {
		input: v.object({ protocolId: v.string(), ref: id }),
		output: v.object({ checked: v.boolean() }),
	},
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:ai-assist": typeof declared;
	}
	interface PluginLiveTopics {
		"tingbok:ai-assist/changed": { protocolId: string };
	}
}
