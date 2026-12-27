import type { HookSpec } from "@tingbok/plugin-sdk";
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
	 * undefined while no group is set or it has none.
	 */
	expectedMembers(typeId: string): Promise<number | undefined>;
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
		/** The list of a protocol changed: `personIds` came onto it, left it, or have other times, roles or proxies. */
		"builtin:attendance/attendance.changed": HookSpec<
			{ protocolId: string; personIds: string[] },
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
