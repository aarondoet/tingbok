/*
 * Which addresses a publication goes to. A target is an email address or the `@handle` of a person or a
 * people group. Handles are read through the people registry (`builtin:people`, optional): archived
 * people and groups are skipped, a group's active members are expanded, and a person without an address
 * is left out. Every decision that leaves someone out carries a reason code, so the delivery log can say why.
 */
import type { AccessLevel } from "./types.ts";

/** One recipient entry of the settings. */
export type RecipientEntry = { target: string; access: AccessLevel };

/** A recipient to send to: its address (lower case), its language and what it came from. */
export type PlannedRecipient = {
	address: string;
	locale: string;
	access: AccessLevel;
	personId?: string;
};

/** A target that is left out, with the reason code the log shows. */
export type OmittedRecipient = { target: string; reason: OmitReason };

/** The reasons a handle in the settings reaches nobody, which the form warns about. */
export const HANDLE_WARNINGS = [
	"unknown-handle",
	"people-unavailable",
	"archived",
] as const;
export type HandleWarning = (typeof HANDLE_WARNINGS)[number];

export type OmitReason =
	| "invalid-target"
	| "unknown-handle"
	| "people-unavailable"
	| "archived"
	| "no-address";

export type Plan = {
	recipients: PlannedRecipient[];
	omitted: OmittedRecipient[];
};

/** The part of `builtin:people` the plan uses (its exports, structurally). */
export interface PeopleDirectory {
	resolveHandle(
		handle: string,
	): Promise<
		| { type: "person"; personId: string; archived: boolean }
		| { type: "people-group"; groupId: string; archived: boolean }
		| undefined
	>;
	membersOf(groupId: string): Promise<{ personId: string }[]>;
	recipientsOf(refs: { personId: string }[]): Promise<{
		recipients: { personId: string; email: string; locale: string }[];
		omitted: { personId: string }[];
	}>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE = /^[a-z0-9](?:[a-z0-9._-]{0,30}[a-z0-9])?$/;

/** An address or a handle, or `undefined` for anything else. */
export function parseTarget(
	raw: string,
):
	| { kind: "address"; address: string }
	| { kind: "handle"; handle: string }
	| undefined {
	const target = raw.trim().toLowerCase();
	if (target.startsWith("@")) {
		const handle = target.slice(1);
		return HANDLE.test(handle) ? { kind: "handle", handle } : undefined;
	}
	return EMAIL.test(target) ? { kind: "address", address: target } : undefined;
}

/** Why the handles among the entries reach nobody now: they are unknown, archived, or the registry does not run. */
export async function handleWarnings(
	entries: readonly RecipientEntry[],
	people: Pick<PeopleDirectory, "resolveHandle"> | undefined,
): Promise<{ target: string; reason: HandleWarning }[]> {
	const warnings = [];
	for (const { target } of entries) {
		const parsed = parseTarget(target);
		if (parsed?.kind !== "handle") continue;
		const reason = await handleWarning(parsed.handle, people);
		if (reason !== undefined) warnings.push({ target, reason });
	}
	return warnings;
}

async function handleWarning(
	handle: string,
	people: Pick<PeopleDirectory, "resolveHandle"> | undefined,
): Promise<HandleWarning | undefined> {
	if (people === undefined) return "people-unavailable";
	const found = await people.resolveHandle(handle);
	if (found === undefined) return "unknown-handle";
	return found.archived ? "archived" : undefined;
}

/**
 * The recipients of the settings' entries. An address used by several entries is sent once, with the
 * more restricted version when one entry asks for it (the internal version wins over the public one).
 */
export async function planRecipients(
	entries: readonly RecipientEntry[],
	people: PeopleDirectory | undefined,
	defaultLocale: string,
): Promise<Plan> {
	const planned = new Map<string, PlannedRecipient>();
	const omitted: OmittedRecipient[] = [];
	const add = (recipient: PlannedRecipient) => {
		const existing = planned.get(recipient.address);
		if (existing === undefined) {
			planned.set(recipient.address, recipient);
		} else if (recipient.access === "internal") {
			existing.access = "internal";
		}
	};

	for (const entry of entries) {
		const parsed = parseTarget(entry.target);
		if (parsed === undefined) {
			omitted.push({ target: entry.target, reason: "invalid-target" });
			continue;
		}
		if (parsed.kind === "address") {
			add({
				address: parsed.address,
				locale: defaultLocale,
				access: entry.access,
			});
			continue;
		}
		if (people === undefined) {
			omitted.push({ target: entry.target, reason: "people-unavailable" });
			continue;
		}
		const handle = await people.resolveHandle(parsed.handle);
		if (handle === undefined) {
			omitted.push({ target: entry.target, reason: "unknown-handle" });
			continue;
		}
		if (handle.archived) {
			omitted.push({ target: entry.target, reason: "archived" });
			continue;
		}
		const refs =
			handle.type === "person"
				? [{ personId: handle.personId }]
				: await people.membersOf(handle.groupId);
		const reached = await people.recipientsOf(refs);
		for (const recipient of reached.recipients) {
			add({
				address: recipient.email.toLowerCase(),
				locale: recipient.locale,
				access: entry.access,
				personId: recipient.personId,
			});
		}
		for (const person of reached.omitted) {
			omitted.push({
				target: `${entry.target} (${person.personId})`,
				reason: "no-address",
			});
		}
	}
	return { recipients: [...planned.values()], omitted };
}
