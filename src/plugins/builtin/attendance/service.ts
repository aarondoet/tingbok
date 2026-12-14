/*
 * The attendance service: reads the `attendees` list of a protocol, resolves its entries through the
 * people plugin, rebuilds the protocol's rows, and answers the exports from the rows. The people
 * access and the parsed tree are injected, so the rules are testable without a plugin host.
 */
import type { PluginDb, PluginExports, SyntaxRoot } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { parse as parseYaml } from "yaml";
import {
	attendanceAt,
	headcount,
	type PresentEntry,
	wasPresent,
} from "./model.ts";
import { attendance, attendeeEntry, PERSON_ID } from "./schema.ts";
import type { AttendanceExports } from "./types.ts";

/** The people plugin's exports this service uses, typed through the SDK. */
export type People = Pick<
	NonNullable<PluginExports["builtin:people"]>,
	"getPerson" | "resolveHandle" | "createGuest"
>;

/** The `attendees` list of a parsed protocol: the leading YAML node's list, or none. */
export function attendeesOf(tree: SyntaxRoot): unknown[] {
	const first = tree.children[0] as
		{ type?: string; value?: unknown } | undefined;
	if (first?.type !== "yaml" || typeof first.value !== "string") return [];
	let data: unknown;
	try {
		data = parseYaml(first.value);
	} catch {
		return [];
	}
	const list = (data as { attendees?: unknown } | null)?.attendees;
	return Array.isArray(list) ? list : [];
}

/** The time window and role of an entry, as the rows keep them. */
type Window = Pick<PresentEntry, "from" | "until" | "role">;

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
	return {
		personId: person.personId,
		displayName: person.displayName,
		kind: person.kind,
		...window,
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
}

/** Rebuilds the rows of one protocol from its document; idempotent, so redelivered events change nothing. */
export async function rebuildProtocol(
	deps: AttendanceDeps,
	protocolId: string,
): Promise<void> {
	const tree = await deps.readTree(protocolId);
	const entries =
		tree === undefined ? [] : await resolveList(attendeesOf(tree), deps.people);
	await deps.db().transaction(async (tx) => {
		await tx.delete(attendance).where(eq(attendance.protocolId, protocolId));
		if (entries.length === 0) return;
		await tx.insert(attendance).values(
			entries.map((entry, position) => ({
				protocolId,
				position,
				personId: entry.personId,
				displayName: entry.displayName,
				fromTime: entry.from ?? null,
				untilTime: entry.until ?? null,
				role: entry.role ?? null,
			})),
		);
	});
}

/** Removes the rows of a deleted protocol. */
export async function forgetProtocol(
	db: () => PluginDb,
	protocolId: string,
): Promise<void> {
	await db().delete(attendance).where(eq(attendance.protocolId, protocolId));
}

/**
 * The entries of a protocol at a time, with each person's kind as the registry has it now (a guest
 * linked to an account is a member from then on) and the person's root after merges.
 */
export async function entriesOf(
	db: () => PluginDb,
	people: People,
	protocolId: string,
	time?: string,
): Promise<PresentEntry[]> {
	const rows = await db()
		.select()
		.from(attendance)
		.where(eq(attendance.protocolId, protocolId));
	const live: PresentEntry[] = [];
	for (const row of rows) {
		const person = await people.getPerson({ personId: row.personId });
		if (person === undefined) continue;
		live.push({
			personId: person.personId,
			displayName: person.displayName,
			kind: person.kind,
			...(row.fromTime === null ? {} : { from: row.fromTime }),
			...(row.untilTime === null ? {} : { until: row.untilTime }),
			...(row.role === null ? {} : { role: row.role }),
		});
	}
	return attendanceAt(live, time);
}

/** The exports answer from the rows: the entries, the head-count and whether a person was there. */
export function exportsOf(
	db: () => PluginDb,
	people: People,
): AttendanceExports {
	return {
		attendanceAt: async (protocolId, time) =>
			(await entriesOf(db, people, protocolId, time)).map(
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
			headcount(await entriesOf(db, people, protocolId), time),
		wasPresent: async (protocolId, person, time) =>
			wasPresent(
				await entriesOf(db, people, protocolId),
				person.personId,
				time,
			),
	};
}
