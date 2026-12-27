/*
 * The attendance service: reads the `attendees` list of a protocol, resolves its entries through the
 * people plugin, rebuilds the protocol's rows, and answers the exports from the rows. The people
 * access and the parsed tree are injected, so the rules are testable without a plugin host.
 */
import type { PluginDb, PluginExports, SyntaxRoot } from "@tingbok/plugin-sdk";
import { eq, sql } from "drizzle-orm";
import * as v from "valibot";
import { attendeesOf } from "./list.ts";
import {
	attendanceAt,
	headcount,
	type PresentEntry,
	type QuorumState,
	type Represented,
	wasPresent,
} from "./model.ts";
import {
	attendance,
	attendanceQuorum,
	attendeeEntry,
	PERSON_ID,
} from "./schema.ts";
import type { AttendanceExports } from "./types.ts";

/** The people plugin's exports this service uses, typed through the SDK. */
export type People = Pick<
	NonNullable<PluginExports["builtin:people"]>,
	"getPerson" | "resolveHandle" | "createGuest"
>;

/** The time window and role of an entry, as the rows keep them. */
type Window = Pick<PresentEntry, "from" | "until" | "role">;

/** The people an entry represents, resolved in the written order; names that resolve to nobody are left out. */
async function proxiesOf(
	written: readonly string[] | undefined,
	people: People,
): Promise<Represented[] | undefined> {
	if (written === undefined) return undefined;
	const resolved: Represented[] = [];
	for (const name of written) {
		const person = await handleOf(name, people);
		if (person !== undefined) {
			resolved.push({
				personId: person.personId,
				displayName: person.displayName,
				kind: person.kind,
			});
		}
	}
	return resolved.length === 0 ? undefined : resolved;
}

/**
 * Resolves one raw entry of the list to the person it names. Undefined for an entry that is not
 * valid, names nobody (an unknown handle, a group), or is a guest without an id yet.
 */
export async function resolveEntry(
	raw: unknown,
	people: People,
): Promise<PresentEntry | undefined> {
	const parsed = v.safeParse(attendeeEntry, raw);
	if (!parsed.success) return undefined;
	const entry = parsed.output;
	const window: Window = typeof entry === "string" ? {} : windowOf(entry);

	const person = await personOf(entry, people);
	if (person === undefined) return undefined;
	const proxyFor =
		typeof entry === "string"
			? undefined
			: await proxiesOf(entry.proxyFor, people);
	const weight =
		typeof entry === "object" && "weight" in entry ? entry.weight : undefined;
	return {
		personId: person.personId,
		displayName: person.displayName,
		kind: person.kind,
		...window,
		...(weight === undefined ? {} : { weight }),
		...(proxyFor === undefined ? {} : { proxyFor }),
	};
}

/** The person a parsed entry names, through the people registry. */
async function personOf(
	entry: v.InferOutput<typeof attendeeEntry>,
	people: People,
) {
	if (typeof entry === "string") return handleOf(entry, people);
	if ("person" in entry) return handleOf(entry.person, people);
	return entry.id === undefined
		? undefined
		: people.getPerson({ personId: entry.id });
}

async function handleOf(value: string, people: People) {
	if (PERSON_ID.test(value)) return people.getPerson({ personId: value });
	const found = await people.resolveHandle(value);
	return found?.type === "person" ? found : undefined;
}

function windowOf(entry: {
	from?: string;
	until?: string;
	role?: string;
}): Window {
	return {
		...(entry.from === undefined ? {} : { from: entry.from }),
		...(entry.until === undefined ? {} : { until: entry.until }),
		...(entry.role === undefined ? {} : { role: entry.role }),
	};
}

/** The entries of a protocol, resolved, in list order; the unresolved ones are left out. */
export async function resolveList(
	list: readonly unknown[],
	people: People,
): Promise<PresentEntry[]> {
	const resolved: PresentEntry[] = [];
	for (const raw of list) {
		const entry = await resolveEntry(raw, people);
		if (entry !== undefined) resolved.push(entry);
	}
	return resolved;
}

export interface AttendanceDeps {
	/** The plugin's database, read when used (the API reader has none at setup). */
	db: () => PluginDb;
	people: People;
	/** The parsed protocol (the internal version: the rows answer for every reader). */
	readTree(protocolId: string): Promise<SyntaxRoot | undefined>;
	/** Runs in the transaction of a rebuild that changed something, with the people whose entries changed. */
	changed?(
		tx: PluginDb,
		change: { personIds: string[]; entries: readonly PresentEntry[] },
	): Promise<void>;
}

type Row = typeof attendance.$inferSelect;

/** The people whose entries differ between two lists; a person's new name is no change of the attendance. */
function differing(before: readonly Row[], after: readonly Row[]): string[] {
	const byPerson = (rows: readonly Row[]) => {
		const found = new Map<string, string>();
		for (const row of rows) {
			const { personId, fromTime, untilTime, role, weight, proxyFor } = row;
			const entry = [fromTime, untilTime, role, weight, proxyFor];
			found.set(
				personId,
				`${found.get(personId) ?? ""}${JSON.stringify(entry)}`,
			);
		}
		return found;
	};
	const [old, now] = [byPerson(before), byPerson(after)];
	return [...new Set([...old.keys(), ...now.keys()])].filter(
		(personId) => old.get(personId) !== now.get(personId),
	);
}

/** Rebuilds the rows of one protocol from its document; idempotent, so redelivered events change nothing. */
export async function rebuildProtocol(
	deps: AttendanceDeps,
	protocolId: string,
): Promise<void> {
	await deps.db().transaction(async (tx) => {
		// raw-sql: one rebuild of a protocol at a time, on every instance. The text is read under the lock, so
		// the rebuild that runs last writes the newest text, however the deliveries interleave.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`attendance-rebuild:${protocolId}`}, 0))`,
		);
		const tree = await deps.readTree(protocolId);
		const entries =
			tree === undefined
				? []
				: await resolveList(attendeesOf(tree), deps.people);
		const rows = entries.map((entry, position): Row => ({
			protocolId,
			position,
			personId: entry.personId,
			displayName: entry.displayName,
			fromTime: entry.from ?? null,
			untilTime: entry.until ?? null,
			role: entry.role ?? null,
			weight: entry.weight ?? null,
			proxyFor: entry.proxyFor?.map((proxy) => proxy.personId) ?? null,
		}));
		const before = await tx
			.delete(attendance)
			.where(eq(attendance.protocolId, protocolId))
			.returning();
		if (rows.length > 0) await tx.insert(attendance).values(rows);
		const personIds = differing(
			before.sort((a, b) => a.position - b.position),
			rows,
		);
		if (personIds.length > 0) await deps.changed?.(tx, { personIds, entries });
	});
}

/** Removes the rows of a deleted protocol. */
export async function forgetProtocol(
	db: () => PluginDb,
	protocolId: string,
): Promise<void> {
	await db().transaction(async (tx) => {
		await tx.delete(attendance).where(eq(attendance.protocolId, protocolId));
		await tx
			.delete(attendanceQuorum)
			.where(eq(attendanceQuorum.protocolId, protocolId));
	});
}

/** Stores whether the quorum is met; true when that differs from the last time. */
export async function storeQuorum(
	tx: PluginDb,
	protocolId: string,
	status: QuorumState["status"],
): Promise<boolean> {
	const [before] = await tx
		.select()
		.from(attendanceQuorum)
		.where(eq(attendanceQuorum.protocolId, protocolId));
	if (before?.status === status) return false;
	await tx
		.insert(attendanceQuorum)
		.values({ protocolId, status })
		.onConflictDoUpdate({
			target: attendanceQuorum.protocolId,
			set: { status },
		});
	return true;
}

/**
 * The entries of a protocol at a time, with each person's kind as the registry has it now (a guest
 * linked to an account is a member from then on) and the person's root after merges.
 */
export async function entriesOf(
	db: () => PluginDb,
	people: People,
	protocolId: string,
): Promise<PresentEntry[]> {
	const rows = await db()
		.select()
		.from(attendance)
		.where(eq(attendance.protocolId, protocolId));
	const live: PresentEntry[] = [];
	for (const row of rows.sort((a, b) => a.position - b.position)) {
		const person = await people.getPerson({ personId: row.personId });
		if (person === undefined) continue;
		const proxyFor = await proxiesOf(row.proxyFor ?? undefined, people);
		live.push({
			personId: person.personId,
			displayName: person.displayName,
			kind: person.kind,
			...(row.fromTime === null ? {} : { from: row.fromTime }),
			...(row.untilTime === null ? {} : { until: row.untilTime }),
			...(row.role === null ? {} : { role: row.role }),
			...(row.weight === null ? {} : { weight: row.weight }),
			...(proxyFor === undefined ? {} : { proxyFor }),
		});
	}
	return live;
}

/** The exports answer from the rows: the entries, the head-count and whether a person was there. */
export function exportsOf(
	entriesAt: (protocolId: string) => Promise<PresentEntry[]>,
): Pick<AttendanceExports, "attendanceAt" | "headcount" | "wasPresent"> {
	return {
		attendanceAt: async (protocolId, time) =>
			attendanceAt(await entriesAt(protocolId), time).map(
				({ personId, displayName, kind, from, until, role }) => ({
					person: { personId },
					displayName,
					kind,
					...(from === undefined ? {} : { from }),
					...(until === undefined ? {} : { until }),
					...(role === undefined ? {} : { role }),
				}),
			),
		headcount: async (protocolId, time) =>
			headcount(await entriesAt(protocolId), time),
		wasPresent: async (protocolId, person, time) =>
			wasPresent(await entriesAt(protocolId), person.personId, time),
	};
}

/**
 * The entries of a protocol as its source lists them now, resolved. The panel reads the source rather
 * than the rows, so it shows its own writes at once, before the rows are rebuilt.
 */
export async function sourceEntries(
	readTree: (protocolId: string) => Promise<SyntaxRoot | undefined>,
	people: People,
	protocolId: string,
): Promise<PresentEntry[]> {
	const tree = await readTree(protocolId);
	return tree === undefined ? [] : resolveList(attendeesOf(tree), people);
}

/** One person's line in the statistics: the protocols counted and the share of them attended. */
export interface PersonStatistics {
	personId: string;
	displayName: string;
	kind: PresentEntry["kind"];
	attended: number;
	rate: number;
	firstAppearance: string;
}

export interface Statistics {
	/** The protocols counted: those of the type in the range that record attendance. */
	protocols: number;
	people: PersonStatistics[];
}

/** A protocol as the statistics need it: its meeting type and its date (`YYYY-MM-DD`). */
export interface StatisticsProtocol {
	typeId: string;
	date: string;
}

/**
 * The attendance statistics of a meeting type over a date range, from the rows. A protocol counts when
 * it has rows in the range; a person's rate is the counted protocols they are on divided by the counted
 * protocols. People are aggregated by their root after merges.
 */
export async function statisticsOf(
	deps: {
		db: () => PluginDb;
		people: People;
		protocol(protocolId: string): Promise<StatisticsProtocol | undefined>;
	},
	typeId: string,
	range: { from?: string; to?: string },
): Promise<Statistics> {
	const rows = await deps
		.db()
		.select({
			protocolId: attendance.protocolId,
			personId: attendance.personId,
		})
		.from(attendance);
	const dates = new Map<string, string>();
	for (const protocolId of new Set(rows.map((row) => row.protocolId))) {
		const protocol = await deps.protocol(protocolId);
		if (protocol === undefined || protocol.typeId !== typeId) continue;
		if (range.from !== undefined && protocol.date < range.from) continue;
		if (range.to !== undefined && protocol.date > range.to) continue;
		dates.set(protocolId, protocol.date);
	}
	const byPerson = new Map<string, Set<string>>();
	for (const row of rows) {
		if (!dates.has(row.protocolId)) continue;
		const set = byPerson.get(row.personId) ?? new Set<string>();
		set.add(row.protocolId);
		byPerson.set(row.personId, set);
	}
	const counted = dates.size;
	type Person = NonNullable<Awaited<ReturnType<People["getPerson"]>>>;
	const aggregated = new Map<
		string,
		{ protocols: Set<string>; person: Person }
	>();
	for (const [personId, protocols] of byPerson) {
		const person = await deps.people.getPerson({ personId });
		if (person === undefined) continue;
		const entry = aggregated.get(person.personId) ?? {
			protocols: new Set<string>(),
			person,
		};
		for (const protocolId of protocols) entry.protocols.add(protocolId);
		aggregated.set(person.personId, entry);
	}
	// Every counted protocol has attendance, so `counted` is at least one wherever a person appears.
	const people = [...aggregated.values()]
		.map(({ protocols, person }) => {
			const attended = protocols.size;
			const first = [...protocols].map((id) => dates.get(id)!).sort()[0]!;
			return {
				personId: person.personId,
				displayName: person.displayName,
				kind: person.kind,
				attended,
				rate: attended / counted,
				firstAppearance: first,
			};
		})
		.sort((a, b) => a.displayName.localeCompare(b.displayName));
	return { protocols: counted, people };
}
