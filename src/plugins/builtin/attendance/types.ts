import type { HookSpec, I18nKey } from "@tingbok/plugin-sdk";
import type { PersonKind } from "./model.ts";

/** One attendee of a protocol as the exports give it: the person (root after merges) and the window. */
export interface AttendanceEntry {
	person: { personId: string };
	displayName: string;
	kind: PersonKind;
	from?: string;
	until?: string;
	role?: string;
}

/** The counts of a protocol at a time, proxies included. */
export interface AttendanceCount {
	/** The members present, with the members represented by proxy. */
	members: number;
	/** Their vote weight: each member's weight for the meeting, 1 unless the group or the entry gives one. */
	weight: number;
	/** How many of `members` are represented by proxy. */
	represented: number;
	/** The guests and contacts present, who do not vote. */
	guests: number;
}

/** One voter at a time: a member present or a proxy holder, with the heads and weight its vote stands for. */
export interface AttendanceVoter {
	person: { personId: string };
	/** Whether the voter is a member; a guest holding proxies votes only for the people it represents. */
	member: boolean;
	heads: number;
	weight: number;
	represented: { personId: string }[];
}

/** Whether somebody may vote, in place of what their kind says: a member votes, a guest or contact does not. */
export interface VoterEligibility {
	eligible: boolean;
	/** Shown beside the person in the attendance panel. */
	reason?: I18nKey;
}

/** What a vote in a protocol reaches. */
export interface AttendanceElectorate {
	/** Whether anybody is on the list of the protocol; without it the counts say nothing. */
	recorded: boolean;
	count: AttendanceCount;
	voters: AttendanceVoter[];
	/** All expected members with the right to vote, and their weight; absent while there is none. */
	all?: { members: number; weight: number };
	/** The people whose right to vote a plugin decided; everybody else has it as a member. */
	decided: { person: { personId: string }; eligible: boolean }[];
}

/**
 * A meeting type's quorum: at least `min` members present, and the members present reaching a fraction of
 * all members (of their heads or, with `weighted`, of their weight); `strict` means more than the fraction.
 */
export interface AttendanceQuorum {
	min?: number;
	fraction?: { num: number; den: number; strict?: boolean };
	weighted?: boolean;
}

/**
 * Another plugin may give or take the right to vote (`voter.eligible`). Every count here follows it: whoever has the
 * right counts as a member, whoever does not as a guest. `attendanceAt` keeps the kinds of the people directory.
 *
 * Who came to a meeting, for whoever the plugin's code acts for (`HH:mm` times on the protocol's date). It is
 * internal: for somebody who may not read the internal parts of the protocol (or of the type's protocols), it looks
 * as if nothing was recorded or set.
 */
export interface AttendanceExports {
	attendanceAt(protocolId: string, time?: string): Promise<AttendanceEntry[]>;
	headcount(
		protocolId: string,
		time?: string,
	): Promise<{ members: number; guests: number; total: number }>;
	wasPresent(
		protocolId: string,
		person: { personId: string },
		time?: string,
	): Promise<boolean>;
	/**
	 * How many members (kind `member`, not archived) the meeting type's expected-members group holds;
	 * undefined while no group is set or it has none. It belongs to no meeting, so no plugin is asked about the
	 * right to vote; `electorateNow` gives the number for a meeting.
	 */
	expectedMembers(typeId: string): Promise<number | undefined>;
	/**
	 * Who is expected at the meetings of a type: the active people of its expected-members group, guests included.
	 * Empty while no group is set.
	 */
	expectedPeople(
		typeId: string,
	): Promise<{ personId: string; displayName: string; kind: PersonKind }[]>;
	/**
	 * The head count of the protocol's current text. `headcount` answers from the rows, which a compile
	 * rebuilds afterwards; this one is for a reader that must not lag behind, such as a compile itself.
	 */
	headcountNow(
		protocolId: string,
	): Promise<{ members: number; guests: number; total: number }>;
	/** The counts at `time` (the whole meeting without one), from the rows like `headcount`. */
	countAt(protocolId: string, time?: string): Promise<AttendanceCount>;
	/** The counts at `time` of the protocol's current text, like `headcountNow`. */
	countNow(protocolId: string, time?: string): Promise<AttendanceCount>;
	/** The voters at `time` of the protocol's current text: who votes, for how many heads and what weight. */
	votersNow(protocolId: string, time?: string): Promise<AttendanceVoter[]>;
	/**
	 * What each of the given votes reaches by the protocol's current text: at its `time` (the whole meeting without
	 * one), and for its motion, from which a plugin may exclude somebody.
	 */
	electorateNow(
		protocolId: string,
		votes: readonly { time?: string; motionId?: string }[],
	): Promise<AttendanceElectorate[]>;
	/** The vote weight of all members of the meeting type's expected-members group; undefined like `expectedMembers`. */
	expectedWeight(typeId: string): Promise<number | undefined>;
	/** The meeting type's quorum; undefined while it sets none. */
	quorumOf(typeId: string): Promise<AttendanceQuorum | undefined>;
	/**
	 * Puts a person on the list of a protocol or takes them off, in its text. As for every write below, a user needs
	 * the permission to edit the protocol, and a published one is refused. Refused for a person nobody knows.
	 */
	setPresent(change: {
		protocolId: string;
		personId: string;
		present: boolean;
	}): Promise<{ changed: boolean }>;
	/**
	 * Writes when a listed person came or left: absent leaves a time as it is, `null` removes it. Somebody who is not
	 * on the list is left alone.
	 */
	setTimes(change: {
		protocolId: string;
		personId: string;
		from?: string | null;
		until?: string | null;
	}): Promise<{ changed: boolean }>;
	/** Puts a guest on the list, as a new person of the people directory. */
	addGuest(guest: {
		protocolId: string;
		name: string;
		note?: string;
	}): Promise<{ personId: string; changed: boolean }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:attendance": AttendanceExports;
	}
	interface PluginSlots {
		/** At the end of the attendance panel of a protocol, for those who may read its internal parts. */
		"builtin:attendance/attendance.panel": {
			protocolId: string;
			canEdit: boolean;
		};
	}
	interface PluginHookPoints {
		/**
		 * Whether somebody may vote, asked for each attendee, each person represented by proxy and each expected
		 * member. With `motionId` it is about that motion only, such as for a conflict of interest; without one about
		 * the whole meeting, as the panel and the quorum count it. The first handler that returns something decides;
		 * `undefined` leaves it to the others, then to `kind`. It is asked at every count, so answer quickly and
		 * without side effects.
		 */
		"builtin:attendance/voter.eligible": HookSpec<
			{
				protocolId: string;
				typeId: string;
				personId: string;
				kind: PersonKind;
				motionId?: string;
			},
			"resolve",
			VoterEligibility
		>;
		/** The list of a protocol changed: `personIds` came onto it, left it, or have other times, roles or proxies. */
		"builtin:attendance/attendance.changed": HookSpec<
			{ protocolId: string; personIds: string[] },
			"after"
		>;
		/**
		 * The people who are expected at the meetings of a type may be others now: its group was changed, somebody
		 * joined or left it, or somebody was archived. Read them with `expectedPeople`.
		 */
		"builtin:attendance/expected.changed": HookSpec<
			{ typeId: string },
			"after"
		>;
		/**
		 * The quorum of a protocol's meeting type is met now, or no longer. It is checked whenever the attendance
		 * changes: on the day of the meeting at the current time, given as `time`, on other days for the whole meeting.
		 * `unknown` says that the number of all members is not known.
		 */
		"builtin:attendance/quorum.changed": HookSpec<
			{
				protocolId: string;
				typeId: string;
				status: "met" | "not-met" | "unknown";
				time?: string;
			},
			"after"
		>;
	}
}
