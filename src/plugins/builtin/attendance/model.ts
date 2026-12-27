/*
 * The attendance rules, pure and table-tested: who was present at a time, and the head-count.
 * Times are `HH:mm` on the protocol's date, so they compare as text; an entry without `from` was
 * there from the start, one without `until` stayed to the end.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";

/** The kinds of the people registry (`builtin:people`). */
export type PersonKind = "member" | "guest" | "contact";

/** A person an attendee holds a proxy for, resolved, with the kind the registry gives today. */
export interface Represented {
	personId: string;
	displayName: string;
	kind: PersonKind;
}

/** One attendee of a protocol with the person resolved and the kind the registry gives today. */
export interface PresentEntry {
	personId: string;
	displayName: string;
	kind: PersonKind;
	from?: string;
	until?: string;
	role?: string;
	/** The entry's own vote weight for this meeting, which wins over the group's. */
	weight?: number;
	/** The people the entry votes for by proxy. */
	proxyFor?: Represented[];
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

/** Whether a plugin gives (`true`) or takes (`false`) a person's right to vote; undefined leaves it to their kind. */
export type VoteRight = (personId: string) => boolean | undefined;

/**
 * The entries with the kinds their right to vote gives them: whoever has it counts as a member, whoever does not
 * as a guest, also among those represented by proxy.
 */
export function withVoteRight(
	entries: readonly PresentEntry[],
	rightOf: VoteRight,
): PresentEntry[] {
	const voting = <Person extends { personId: string; kind: PersonKind }>(
		person: Person,
	): Person => {
		const right = rightOf(person.personId);
		return right === undefined
			? person
			: { ...person, kind: right ? "member" : "guest" };
	};
	return entries.map((entry) => ({
		...voting(entry),
		...(entry.proxyFor === undefined
			? {}
			: { proxyFor: entry.proxyFor.map(voting) }),
	}));
}

/** The vote weight of a person by the meeting type's expected-members group: 1 for anyone it does not weigh. */
export type GroupWeight = (personId: string) => number;

/** Who votes at a time, and with how much: each member present, plus the members they represent. */
export interface Voter {
	personId: string;
	/** Whether the voter is a member; a guest votes only for the people it represents. */
	member: boolean;
	/** The heads the voter's vote stands for: itself (a member) and each person it represents. */
	heads: number;
	weight: number;
	/** The people it represents, in the written order. */
	represented: string[];
}

/**
 * The voters at `time`. A member counts once, with the weight of its first entry that gives one (present
 * or not), else the group's. A proxy counts while its holder is present, only for a member who is not
 * present and not already represented by an earlier entry. A guest without proxies is no voter.
 */
export function votersAt(
	entries: readonly PresentEntry[],
	groupWeight: GroupWeight,
	time?: string,
): Voter[] {
	const own = new Map<string, number>();
	for (const entry of entries) {
		if (entry.weight !== undefined && !own.has(entry.personId)) {
			own.set(entry.personId, entry.weight);
		}
	}
	const present = attendanceAt(entries, time);
	const voters = new Map<string, Voter>();
	for (const entry of present) {
		if (voters.has(entry.personId)) continue;
		const member = entry.kind === "member";
		voters.set(entry.personId, {
			personId: entry.personId,
			member,
			heads: member ? 1 : 0,
			weight: member
				? (own.get(entry.personId) ?? groupWeight(entry.personId))
				: 0,
			represented: [],
		});
	}
	const taken = new Set<string>();
	for (const entry of present) {
		const holder = voters.get(entry.personId)!;
		for (const proxy of entry.proxyFor ?? []) {
			if (
				proxy.kind !== "member" ||
				voters.has(proxy.personId) ||
				taken.has(proxy.personId)
			) {
				continue;
			}
			taken.add(proxy.personId);
			holder.heads += 1;
			holder.weight += groupWeight(proxy.personId);
			holder.represented.push(proxy.personId);
		}
	}
	return [...voters.values()].filter((voter) => voter.heads > 0);
}

/** The counts at a time, proxies included. */
export interface Count {
	/** The members present, with the members represented by proxy. */
	members: number;
	/** Their vote weight. */
	weight: number;
	/** How many of `members` are represented by proxy. */
	represented: number;
	/** The guests and contacts present, who do not vote. */
	guests: number;
}

export function countAt(
	entries: readonly PresentEntry[],
	groupWeight: GroupWeight,
	time?: string,
): Count {
	const voters = votersAt(entries, groupWeight, time);
	let members = 0;
	let weight = 0;
	let represented = 0;
	for (const voter of voters) {
		members += voter.heads;
		weight += voter.weight;
		represented += voter.represented.length;
	}
	return {
		members,
		weight,
		represented,
		guests: headcount(entries, time).guests,
	};
}

/** A fraction to reach, or with `strict` to exceed. */
export interface Fraction {
	num: number;
	den: number;
	strict?: boolean;
}

/**
 * A meeting type's quorum: at least `min` members present (heads), and present members reaching a
 * fraction of all members, of their heads or, with `weighted`, of their weight.
 */
export interface Quorum {
	min?: number;
	fraction?: Fraction;
	weighted?: boolean;
}

/** The quorum the settings describe; a fraction needs both numbers. Undefined when it requires nothing. */
export function quorumOfSetting(
	setting:
		| {
				min?: number | undefined;
				num?: number | undefined;
				den?: number | undefined;
				strict?: boolean | undefined;
				weighted?: boolean | undefined;
		  }
		| undefined,
): Quorum | undefined {
	if (setting === undefined) return undefined;
	const { min, num, den, strict, weighted } = setting;
	const fraction =
		num !== undefined && den !== undefined && num <= den
			? { num, den, ...(strict ? { strict } : {}) }
			: undefined;
	if (min === undefined && fraction === undefined) return undefined;
	return {
		...(min === undefined ? {} : { min }),
		...(fraction === undefined ? {} : { fraction }),
		...(weighted && fraction !== undefined ? { weighted } : {}),
	};
}

/** The least part of `whole` that reaches the fraction (or exceeds it, when strict). */
export function neededFor(fraction: Fraction, whole: number): number {
	const exact = fraction.num * whole;
	const floor = Math.floor(exact / fraction.den);
	if (fraction.strict) return floor + 1;
	return floor * fraction.den === exact ? floor : floor + 1;
}

/** Whether a quorum is met, and what it needs; `unknown` when the fraction's whole is not known. */
export type QuorumState =
	| { status: "unknown" }
	| {
			status: "met" | "not-met";
			/** The members needed by heads (`min`, and the fraction when not weighted). */
			heads?: number;
			/** The weight needed by a weighted fraction. */
			weight?: number;
	  };

export function quorumState(
	quorum: Quorum,
	count: Pick<Count, "members" | "weight">,
	all: { members?: number | undefined; weight?: number | undefined },
): QuorumState {
	let heads = quorum.min;
	let weight: number | undefined;
	if (quorum.fraction !== undefined) {
		const whole = quorum.weighted ? all.weight : all.members;
		if (whole === undefined || whole === 0) return { status: "unknown" };
		const needed = neededFor(quorum.fraction, whole);
		if (quorum.weighted) weight = needed;
		else heads = Math.max(heads ?? 0, needed);
	}
	const met =
		(heads === undefined || count.members >= heads) &&
		(weight === undefined || count.weight >= weight);
	return {
		status: met ? "met" : "not-met",
		...(heads === undefined ? {} : { heads }),
		...(weight === undefined ? {} : { weight }),
	};
}

/**
 * The wall-clock time (`HH:mm`) of `now` in the zone when it falls on the protocol's date, so a panel can
 * show the counts of the running meeting; undefined on any other day.
 */
export function liveTime(
	date: Temporal.PlainDate,
	now: Temporal.Instant,
	timeZone: string,
): string | undefined {
	const here = now.toZonedDateTimeISO(timeZone);
	if (Temporal.PlainDate.compare(here.toPlainDate(), date) !== 0)
		return undefined;
	return `${String(here.hour).padStart(2, "0")}:${String(here.minute).padStart(2, "0")}`;
}
