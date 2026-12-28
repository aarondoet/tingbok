/*
 * The plain values the plugin shares between its server and its pages, and what other plugins see of it: the events of
 * a poll.
 */

/** `dates` looks for a date, `question` asks something else. */
export const KINDS = ["dates", "question"] as const;
export type Kind = (typeof KINDS)[number];

/** `ended`: nobody can answer any more. `decided`: a date was chosen as well. */
export const STATES = ["open", "ended", "decided"] as const;
export type State = (typeof STATES)[number];

export const ANSWERS = ["yes", "maybe", "no"] as const;
export type Answer = (typeof ANSWERS)[number];
/** What somebody answered, by option. In a question only the options they chose are there, as `yes`. */
export type Answers = Record<string, Answer>;

/** What becomes of a chosen date: a planned protocol, a calendar event, or only a mail to everybody. */
export const TARGETS = ["meeting", "event", "note"] as const;
export type Target = (typeof TARGETS)[number];

/** A date to choose, as wall-clock times `YYYY-MM-DDTHH:mm`, or an answer to choose. */
export interface PollOption {
	id: string;
	label?: string;
	start?: string;
	end?: string;
}

export const TITLE_MAX = 200;
export const TEXT_MAX = 5000;
export const LABEL_MAX = 200;
export const NAME_MAX = 100;
export const OPTIONS_MAX = 50;
/** The most people who can take part in a poll, those who come through the shared link among them. */
export const PEOPLE_MAX = 300;
export const ADDRESSES_MAX = 100;

declare module "@tingbok/plugin-sdk" {
	interface PluginEvents {
		/** A poll began. */
		"tingbok:polls/poll.started": { pollId: string };
		/** Nobody can answer a poll any more. `byDeadline` is false when somebody ended it. */
		"tingbok:polls/poll.ended": { pollId: string; byDeadline: boolean };
		/** A date was chosen, after `poll.ended`. `protocolId` names the protocol that was planned for it. */
		"tingbok:polls/poll.decided": { pollId: string; protocolId?: string };
	}
}
