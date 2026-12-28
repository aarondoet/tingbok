/* The actions of the plugin: what its pages send and get. */
import * as v from "valibot";
import {
	ADDRESSES_MAX,
	ANSWERS,
	KINDS,
	LABEL_MAX,
	NAME_MAX,
	OPTIONS_MAX,
	PEOPLE_MAX,
	STATES,
	TARGETS,
	TEXT_MAX,
	TITLE_MAX,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const token = id;
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));
const choice = v.object({ value: v.string(), label: v.string() });
const time = v.pipe(v.string(), v.maxLength(16));
const answers = v.record(id, v.picklist(ANSWERS));

/** Why a poll was not started. */
export const CREATE_PROBLEMS = [
	"title",
	"options-few",
	"options-many",
	"slot",
	"slot-past",
	"label",
	"twice",
	"deadline",
	"nobody",
	"person",
	"too-many-people",
	"too-many-polls",
] as const;

/** Why answers were not taken. */
export const ANSWER_PROBLEMS = [
	"gone",
	"over",
	"incomplete",
	"name",
	"full",
	"too-many",
] as const;

/** Why a date was not chosen. */
export const DECIDE_PROBLEMS = [
	"gone",
	"decided",
	"option",
	"type",
	"calendar",
] as const;

/** Who answers: somebody signed in names the poll, somebody with a link its token. */
const who = { id: v.optional(id), token: v.optional(token) };

const option = v.object({
	id: v.string(),
	label: v.optional(v.string()),
	start: v.optional(v.string()),
	end: v.optional(v.string()),
});

/** A poll as one reader sees it. */
export const pollView = v.object({
	id: v.string(),
	kind: v.picklist(KINDS),
	title: v.string(),
	body: v.string(),
	state: v.picklist(STATES),
	/** The name of whoever started it. */
	organiser: v.string(),
	timeZone: v.string(),
	deadline: v.optional(v.string()),
	options: v.array(option),
	multiple: v.boolean(),
	anonymous: v.boolean(),
	/** Everybody who is asked sees who answered what. */
	open: v.boolean(),
	/** The reader runs the poll. */
	mine: v.boolean(),
	/** The reader came through the shared link and has not answered: they enter a name. */
	joining: v.boolean(),
	/** The reader is asked and the poll is open. */
	mayAnswer: v.boolean(),
	/** What the reader answered so far. */
	own: v.optional(answers),
	/** The reader's part in an anonymous poll, for the box of the voting plugin: a `VoterBallot`. */
	ballot: v.optional(v.unknown()),
	/** Who answered what, for whoever may see it; for the organiser also who has not answered. */
	people: v.optional(
		v.array(
			v.object({
				id: v.string(),
				name: v.string(),
				viaLink: v.boolean(),
				/** Nobody could write to them, and they cannot sign in. */
				unreachable: v.boolean(),
				answers: v.optional(answers),
			}),
		),
	),
	/** How often each option was chosen, for whoever may see it. */
	counts: v.optional(
		v.record(v.string(), v.object({ yes: v.number(), maybe: v.number() })),
	),
	/** For the organiser of an anonymous poll: how many of how many have answered. */
	turnout: v.optional(v.object({ answered: v.number(), asked: v.number() })),
	/** For the organiser: the link for everybody, when there is one. */
	link: v.optional(v.string()),
	/** The option that was chosen, and what became of it. */
	chosen: v.optional(v.string()),
	outcome: v.optional(v.picklist(TARGETS)),
	/** The planned protocol, for whoever may read it. */
	protocol: v.optional(v.string()),
});
export type PollView = v.InferOutput<typeof pollView>;

const done = v.object({ done: v.boolean() });
const answerProblem = v.optional(v.picklist(ANSWER_PROBLEMS));

export const declared = {
	/** The polls the reader runs or is asked in. */
	list: {
		input: v.object({}),
		output: v.object({
			polls: v.array(
				v.object({
					id: v.string(),
					title: v.string(),
					kind: v.picklist(KINDS),
					state: v.picklist(STATES),
					deadline: v.optional(v.string()),
					mine: v.boolean(),
					/** The reader is asked and has not answered. */
					waiting: v.boolean(),
				}),
			),
			/** There are older ones that the list leaves out. */
			more: v.boolean(),
			mayCreate: v.boolean(),
		}),
	},
	poll: {
		input: v.object({ id: v.optional(v.string()) }),
		output: v.object({ poll: v.optional(pollView) }),
	},
	/** The same for somebody with a link. */
	linked: {
		input: v.object({ token: v.optional(v.string()) }),
		output: v.object({ poll: v.optional(pollView) }),
	},

	// -- Answering -------------------------------------------------------------------------------------------
	answer: {
		input: v.object({ ...who, answers }),
		output: v.object({ problem: answerProblem }),
	},
	/** The first answer of somebody who came through the shared link. `token` is their own link from then on. */
	join: {
		input: v.object({ token, name: text(NAME_MAX), answers }),
		output: v.object({ token: v.optional(v.string()), problem: answerProblem }),
	},
	/** Signs the paper of an anonymous poll. The vote on it goes to the voting plugin. */
	papers: {
		input: v.object({
			...who,
			blinded: v.pipe(
				v.array(v.pipe(v.string(), v.maxLength(2000))),
				v.maxLength(1),
			),
		}),
		output: v.unknown(),
	},

	// -- Running a poll --------------------------------------------------------------------------------------
	form: {
		input: v.object({}),
		output: v.object({
			timeZone: v.string(),
			/** The organiser as somebody to ask, when the directory knows them. */
			self: v.optional(choice),
			/** Mail is set up. */
			mail: v.boolean(),
		}),
	},
	create: {
		input: v.object({
			kind: v.picklist(KINDS),
			title: text(TITLE_MAX),
			body: text(TEXT_MAX),
			options: v.pipe(
				v.array(
					v.object({
						label: v.optional(text(LABEL_MAX)),
						start: v.optional(time),
						end: v.optional(time),
					}),
				),
				v.maxLength(OPTIONS_MAX),
			),
			anonymous: v.boolean(),
			multiple: v.boolean(),
			open: v.boolean(),
			deadline: v.optional(time),
			/** `person:<id>` and `group:<id>`, as the picker of the directory names them. */
			people: v.pipe(v.array(v.string()), v.maxLength(PEOPLE_MAX)),
			addresses: v.pipe(
				v.array(
					v.object({
						address: v.pipe(v.string(), v.email(), v.maxLength(320)),
						name: v.optional(text(NAME_MAX)),
					}),
				),
				v.maxLength(ADDRESSES_MAX),
			),
			/** Makes a link for everybody. */
			link: v.boolean(),
		}),
		output: v.object({
			id: v.optional(v.string()),
			problem: v.optional(v.picklist(CREATE_PROBLEMS)),
		}),
	},
	/** Makes a new shared link, or takes it away. An earlier link no longer works. */
	link: { input: v.object({ id, on: v.boolean() }), output: done },
	/** Removes somebody who came through the shared link. */
	removePerson: { input: v.object({ id, person: id }), output: done },
	end: { input: v.object({ id }), output: done },
	remove: { input: v.object({ id }), output: done },
	/** What the organiser can make of a chosen date. */
	targets: {
		input: v.object({}),
		output: v.object({
			/** The meeting types the organiser may plan protocols of. */
			types: v.array(choice),
			calendar: v.boolean(),
			mail: v.boolean(),
		}),
	},
	decide: {
		input: v.object({
			id,
			option: id,
			as: v.picklist(TARGETS),
			typeId: v.optional(id),
			calendarId: v.optional(id),
		}),
		output: v.object({ problem: v.optional(v.picklist(DECIDE_PROBLEMS)) }),
	},
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:polls": typeof declared;
	}
}
