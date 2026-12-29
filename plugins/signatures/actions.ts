/* The actions of the plugin: what its pages send and get. */
import * as v from "valibot";
import {
	CERTIFICATE_STATES,
	DAYS_MAX,
	LEVELS,
	NAME_MAX,
	ROLES_MAX,
	STATES,
	VERSIONS,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
/** A key or a signature of a browser, in Base64. */
const bytes = v.pipe(v.string(), v.base64(), v.maxLength(500));
const choice = v.object({ id: v.string(), name: v.string() });

/** Why nobody signed. */
export const SIGN_PROBLEMS = [
	"gone",
	"internal",
	"approval",
	"taken",
	"not-member",
	"twice",
	"confirm",
	"file",
	/** The meeting type asks for another level since. */
	"level",
	// Only for signatures with certificates:
	"setup",
	"moved",
	"service",
] as const;

/** Why the roles of a meeting type were not saved. */
export const SETTINGS_PROBLEMS = ["names", "group", "level"] as const;

/** Somebody's signature. Without a name when the person was forgotten since; `at` is a wall-clock time. */
const signed = v.object({ name: v.optional(v.string()), at: v.string() });

/** The signatures of a published protocol, as one reader sees them. */
export const protocolView = v.object({
	requestId: v.string(),
	state: v.picklist(STATES),
	level: v.picklist(LEVELS),
	timeZone: v.string(),
	roles: v.array(
		v.object({
			id: v.string(),
			name: v.string(),
			signature: v.optional(signed),
		}),
	),
	/** The checksums that are signed. The one of the complete version is for the readers of the internal parts. */
	publicHash: v.string(),
	internalHash: v.optional(v.string()),
	/** What the reader can sign for; only somebody in the people group of an open role gets this. */
	own: v.optional(
		v.object({
			roles: v.array(v.string()),
			/** May read everything that is signed. */
			mayRead: v.boolean(),
			/** Until when the reader has confirmed who they are, as a wall-clock time. */
			confirmedUntil: v.optional(v.string()),
		}),
	),
});
export type ProtocolView = v.InferOutput<typeof protocolView>;

export const declared = {
	/** What the page of a protocol shows. */
	panel: {
		input: v.object({ protocolId: id }),
		output: v.object({
			slug: v.optional(v.string()),
			view: v.optional(protocolView),
			/** The signatures of an earlier publication, for the readers of the internal parts. */
			voided: v.optional(
				v.object({
					at: v.string(),
					signatures: v.array(
						v.object({ role: v.string(), ...signed.entries }),
					),
				}),
			),
			/** The reader may ask for signatures of a protocol that needs none so far. */
			mayRequest: v.boolean(),
		}),
	},
	/** The page about the signatures of a protocol, for everybody who may read it. */
	details: {
		input: v.object({ slug: v.optional(v.string()) }),
		output: v.object({
			protocol: v.optional(
				v.object({
					slug: v.string(),
					typeName: v.string(),
					date: v.string(),
					view: protocolView,
				}),
			),
		}),
	},
	/** The protocols whoever is signed in can sign now, those that wait longest first. */
	waiting: {
		input: v.object({}),
		output: v.object({
			protocols: v.array(
				v.object({
					slug: v.string(),
					typeName: v.string(),
					date: v.string(),
					roles: v.array(v.string()),
					/** `YYYY-MM-DD`. */
					since: v.string(),
				}),
			),
			more: v.boolean(),
		}),
	},
	sign: {
		input: v.object({ requestId: id, roleId: id }),
		output: v.object({ problem: v.optional(v.picklist(SIGN_PROBLEMS)) }),
	},
	/** The first half of a signature with a certificate: certifies a key, and answers what it has to sign. */
	prepare: {
		input: v.object({ requestId: id, roleId: id, publicKey: bytes }),
		output: v.object({
			problem: v.optional(v.picklist(SIGN_PROBLEMS)),
			attempt: v.optional(
				v.object({ id: v.string(), toSign: v.array(v.string()) }),
			),
		}),
	},
	/** The second half: the signatures of what `prepare` answered, in the same order. */
	complete: {
		input: v.object({
			attemptId: id,
			signatures: v.pipe(v.array(bytes), v.maxLength(VERSIONS.length)),
		}),
		output: v.object({ problem: v.optional(v.picklist(SIGN_PROBLEMS)) }),
	},
	/** Asks for signatures of a published protocol that needs none so far. */
	ask: {
		input: v.object({ protocolId: id }),
		output: v.object({ done: v.boolean() }),
	},

	// -- The settings of a meeting type ----------------------------------------------------------------------
	typeSettings: {
		input: v.object({ typeId: id }),
		output: v.object({
			roles: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					groupId: v.string(),
				}),
			),
			level: v.picklist(LEVELS),
			certificates: v.object({
				state: v.picklist(CERTIFICATE_STATES),
				/** The last day of the issuing certificate, `YYYY-MM-DD`. */
				until: v.optional(v.string()),
			}),
			needsApproval: v.boolean(),
			remindDays: v.number(),
			groups: v.array(choice),
			/** Whether the app knows approvals of minutes. */
			approvals: v.boolean(),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: id,
			roles: v.pipe(
				v.array(
					v.object({
						id,
						name: v.pipe(v.string(), v.trim(), v.maxLength(NAME_MAX)),
						groupId: v.pipe(v.string(), v.maxLength(64)),
					}),
				),
				v.maxLength(ROLES_MAX),
			),
			level: v.picklist(LEVELS),
			needsApproval: v.boolean(),
			remindDays: v.pipe(
				v.number(),
				v.integer(),
				v.minValue(0),
				v.maxValue(DAYS_MAX),
			),
		}),
		output: v.object({ problem: v.optional(v.picklist(SETTINGS_PROBLEMS)) }),
	},
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:signatures": typeof declared;
	}
}
