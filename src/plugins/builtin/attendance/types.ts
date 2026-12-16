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

/** The exports of `builtin:attendance` (`HH:mm` times on the protocol's date). */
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
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:attendance": AttendanceExports;
	}
}
