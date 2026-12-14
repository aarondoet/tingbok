/*
 * The attendance rules, pure and table-tested: who was present at a time, and the head-count.
 * Times are `HH:mm` on the protocol's date, so they compare as text; an entry without `from` was
 * there from the start, one without `until` stayed to the end.
 */

/** The kinds of the people registry (`builtin:people`). */
export type PersonKind = "member" | "guest" | "contact";

/** One attendee of a protocol with the person resolved and the kind the registry gives today. */
export interface PresentEntry {
	personId: string;
	displayName: string;
	kind: PersonKind;
	from?: string;
	until?: string;
	role?: string;
}

/** Whether an entry counts at `time`: from its arrival up to, not including, its departure. Any entry counts without a time. */
export function presentAt(entry: PresentEntry, time?: string): boolean {
	if (time === undefined) return true;
	return (
		(entry.from === undefined || entry.from <= time) &&
		(entry.until === undefined || time < entry.until)
	);
}

/** The entries present at `time`, all of them without one. */
export function attendanceAt(
	entries: readonly PresentEntry[],
	time?: string,
): PresentEntry[] {
	return entries.filter((entry) => presentAt(entry, time));
}

/**
 * The head-count at `time`. Each person counts once. Members are counted apart from guests and
 * contacts, which do not vote (`guests` includes contacts).
 */
export function headcount(
	entries: readonly PresentEntry[],
	time?: string,
): { members: number; guests: number; total: number } {
	const seen = new Map<string, PersonKind>();
	for (const entry of attendanceAt(entries, time)) {
		if (!seen.has(entry.personId)) seen.set(entry.personId, entry.kind);
	}
	let members = 0;
	let guests = 0;
	for (const kind of seen.values()) {
		if (kind === "member") members += 1;
		else guests += 1;
	}
	return { members, guests, total: members + guests };
}

/** Whether a person is present at `time` (any entry of the person counts). */
export function wasPresent(
	entries: readonly PresentEntry[],
	personId: string,
	time?: string,
): boolean {
	return attendanceAt(entries, time).some(
		(entry) => entry.personId === personId,
	);
}

/**
 * The `attendees` list after one person is ticked present or absent. Present adds a `person` entry
 * unless one is there already; absent drops every `person` entry with that id. An unchanged list comes
 * back as it was, so the write changes nothing.
 */
export function withPresence(
	current: unknown,
	personId: string,
	present: boolean,
): unknown {
	const list: unknown[] = Array.isArray(current) ? current : [];
	const isPerson = (entry: unknown): boolean =>
		typeof entry === "object" &&
		entry !== null &&
		(entry as { person?: unknown }).person === personId;
	if (present) {
		return list.some(isPerson) ? current : [...list, { person: personId }];
	}
	const rest = list.filter((entry) => !isPerson(entry));
	return rest.length === list.length ? current : rest;
}
