/*
 * Which addresses a publication goes to. A target is an email address, the `@handle` of a person or a people group,
 * or the recipients another plugin finds, written `<plugin>/<type>` with an optional `:<value>` (`registerRecipientType`).
 * Handles are read through the people registry (`builtin:people`, optional): archived
 * people and groups are skipped, a group's active members are expanded, and a person without an address
 * is left out. Every decision that leaves someone out carries a reason code, so the delivery log can say why.
 */
import {
	type AccessLevel,
	DEFAULT_LOCALE,
	type RecipientType,
} from "./types.ts";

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

/** The reasons a handle or a plugin's recipients in the settings reach nobody, which the form warns about. */
export const HANDLE_WARNINGS = [
	"unknown-handle",
	"people-unavailable",
	"archived",
	"unknown-type",
] as const;
export type HandleWarning = (typeof HANDLE_WARNINGS)[number];

export type OmitReason =
	| "invalid-target"
	| "unknown-handle"
	| "people-unavailable"
	| "archived"
	| "unknown-type"
	| "no-address";

export type Plan = {
	recipients: PlannedRecipient[];
	omitted: OmittedRecipient[];
	/** What a plugin threw instead of naming its recipients: the caller reports it after queueing the others. */
	failures: unknown[];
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
const TYPE = /^([a-z0-9-]+:[a-z0-9-]+\/[a-z][a-z0-9_-]*)(?::(.*))?$/;
const HANDLE = /^[a-z0-9](?:[a-z0-9._-]{0,30}[a-z0-9])?$/;

/** The key of a plugin's recipients in a target, and the value after it (empty without one). */
export function typeOfTarget(
	target: string,
): { key: string; value: string } | undefined {
	const match = TYPE.exec(target.trim());
	return match === null
		? undefined
		: { key: match[1]!, value: (match[2] ?? "").trim() };
}

/** The target that names a plugin's recipients. */
export const targetOfType = (key: string, value: string): string =>
	value === "" ? key : `${key}:${value}`;

/** An address, a handle or a plugin's recipients, or `undefined` for anything else. */
export function parseTarget(
	raw: string,
):
	| { kind: "address"; address: string }
	| { kind: "handle"; handle: string }
	| { kind: "type"; key: string; value: string }
	| undefined {
	const type = typeOfTarget(raw);
	if (type !== undefined) return { kind: "type", ...type };
	const target = raw.trim().toLowerCase();
	if (target.startsWith("@")) {
		const handle = target.slice(1);
		return HANDLE.test(handle) ? { kind: "handle", handle } : undefined;
	}
	return EMAIL.test(target) ? { kind: "address", address: target } : undefined;
}

/** Finds the recipients a plugin registered, by key; `undefined` while no enabled plugin has them. */
export type RecipientTypes = (
	key: string,
) => Pick<RecipientType, "resolve"> | undefined;

/**
 * Why the entries reach nobody now: a handle is unknown or archived, or the plugin that knows the people or the
 * recipients does not run.
 */
export async function handleWarnings(
	entries: readonly RecipientEntry[],
	people: Pick<PeopleDirectory, "resolveHandle"> | undefined,
	types: RecipientTypes,
): Promise<{ target: string; reason: HandleWarning }[]> {
	const warnings: { target: string; reason: HandleWarning }[] = [];
	for (const { target } of entries) {
		const parsed = parseTarget(target);
		if (parsed?.kind === "type" && types(parsed.key) === undefined) {
			warnings.push({ target, reason: "unknown-type" });
		}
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
	{
		people,
		types,
		protocol,
	}: {
		people: PeopleDirectory | undefined;
		types: RecipientTypes;
		/** What the mail is about, for the plugins that name recipients. */
		protocol: { protocolId: string; typeId: string };
	},
): Promise<Plan> {
	const planned = new Map<string, PlannedRecipient>();
	const omitted: OmittedRecipient[] = [];
	const failures: unknown[] = [];
	const add = (recipient: PlannedRecipient) => {
		const existing = planned.get(recipient.address);
		if (existing === undefined) {
			planned.set(recipient.address, recipient);
		} else if (recipient.access === "internal") {
			existing.access = "internal";
		}
	};
	const addPeople = async (
		{ target, access }: RecipientEntry,
		directory: PeopleDirectory,
		refs: { personId: string }[],
	) => {
		const reached = await directory.recipientsOf(refs);
		for (const { email, locale, personId } of reached.recipients) {
			add({ address: email.toLowerCase(), locale, access, personId });
		}
		for (const { personId } of reached.omitted) {
			omitted.push({ target: `${target} (${personId})`, reason: "no-address" });
		}
	};

	for (const entry of entries) {
		const { target, access } = entry;
		const leaveOut = (reason: OmitReason) => omitted.push({ target, reason });
		const parsed = parseTarget(target);
		if (parsed === undefined) {
			leaveOut("invalid-target");
			continue;
		}
		if (parsed.kind === "address") {
			add({ address: parsed.address, locale: DEFAULT_LOCALE, access });
			continue;
		}
		if (parsed.kind === "type") {
			const type = types(parsed.key);
			if (type === undefined) {
				leaveOut("unknown-type");
				continue;
			}
			let found;
			try {
				found = await type.resolve({
					...protocol,
					value: parsed.value,
					access,
				});
			} catch (error) {
				failures.push(error);
				continue;
			}
			const refs: { personId: string }[] = [];
			for (const recipient of found) {
				if ("personId" in recipient) {
					refs.push({ personId: recipient.personId });
					continue;
				}
				const address = parseTarget(recipient.address);
				if (address?.kind === "address") {
					add({
						address: address.address,
						locale: recipient.locale ?? DEFAULT_LOCALE,
						access,
					});
				} else {
					omitted.push({
						target: `${target} (${recipient.address})`,
						reason: "invalid-target",
					});
				}
			}
			if (refs.length === 0) continue;
			if (people === undefined) leaveOut("people-unavailable");
			else await addPeople(entry, people, refs);
			continue;
		}
		if (people === undefined) {
			leaveOut("people-unavailable");
			continue;
		}
		const handle = await people.resolveHandle(parsed.handle);
		if (handle === undefined) {
			leaveOut("unknown-handle");
			continue;
		}
		if (handle.archived) {
			leaveOut("archived");
			continue;
		}
		await addPeople(
			entry,
			people,
			handle.type === "person"
				? [{ personId: handle.personId }]
				: await people.membersOf(handle.groupId),
		);
	}
	return { recipients: [...planned.values()], omitted, failures };
}
