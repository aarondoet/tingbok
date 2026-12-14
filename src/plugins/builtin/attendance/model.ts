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

/** The person an entry of the `attendees` list names: a person entry's `person`, a guest entry's `id`. */
export function personIdOf(entry: unknown): string | undefined {
	if (typeof entry !== "object" || entry === null) return undefined;
	const record = entry as { person?: unknown; id?: unknown };
	if (typeof record.person === "string") return record.person;
	return typeof record.id === "string" ? record.id : undefined;
}

/**
 * The `attendees` list after one person is ticked present or absent. Present adds a `person` entry
 * unless the person is listed already; absent drops every entry of the person. An unchanged list comes
 * back as it was, so the write changes nothing.
 */
export function withPresence(
	current: unknown,
	personId: string,
	present: boolean,
): unknown {
	const list: unknown[] = Array.isArray(current) ? current : [];
	const listed = list.some((entry) => personIdOf(entry) === personId);
	if (present) {
		return listed ? current : [...list, { person: personId }];
	}
	const rest = list.filter((entry) => personIdOf(entry) !== personId);
	return rest.length === list.length ? current : rest;
}

/** The times of a listed person: `undefined` leaves a time as it is, `null` clears it, a clock sets it. */
export interface PersonTimes {
	from?: string | null;
	until?: string | null;
}

/**
 * The `attendees` list after a listed person's arrival and departure times change. A person who is not
 * listed is left alone, so the list comes back unchanged.
 */
export function withTimes(
	current: unknown,
	personId: string,
	times: PersonTimes,
): unknown {
	if (!Array.isArray(current)) return current;
	return current.map((entry) => {
		if (personIdOf(entry) !== personId) return entry;
		const next: Record<string, unknown> = { ...(entry as object) };
		for (const key of ["from", "until"] as const) {
			const value = times[key];
			if (value === undefined) continue;
			if (value === null) delete next[key];
			else next[key] = value;
		}
		return next;
	});
}

/**
 * The `attendees` list with a guest added: its name as this protocol records it, and its person id when
 * the person exists already. Without an id the ID assignment pass completes the entry.
 */
export function withGuest(
	current: unknown,
	name: string,
	personId?: string,
): unknown[] {
	const list: unknown[] = Array.isArray(current) ? current : [];
	const entry =
		personId === undefined ? { guest: name } : { guest: name, id: personId };
	return [...list, entry];
}

/** The `attendees` list with the id of the last guest of that name that has none yet (the one just added). */
export function withGuestId(
	current: unknown,
	name: string,
	personId: string,
): unknown {
	if (!Array.isArray(current)) return current;
	let index = -1;
	current.forEach((entry, position) => {
		if (
			typeof entry === "object" &&
			entry !== null &&
			(entry as { guest?: unknown }).guest === name &&
			(entry as { id?: unknown }).id === undefined
		) {
			index = position;
		}
	});
	if (index === -1) return current;
	return current.map((entry, position) =>
		position === index ? { ...(entry as object), id: personId } : entry,
	);
}
