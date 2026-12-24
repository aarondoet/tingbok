/*
 * Which records are due (ADR 0074). The preview and the run ask the same functions, so what an administrator
 * confirms is what a run marks. A record is due when a policy covers it, it is older than the policy's age, no
 * legal hold keeps it, and its dataset's purge, tried as a dry run, would change it. A person must also appear in
 * no other dataset but a log.
 */
import type {
	DatasetConsumer,
	DatasetInfo,
	DatasetRef,
	ProtocolReader,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { EXEMPT } from "./decisions.ts";
import { PEOPLE, type Policy, type PolicyStatus, PROTOCOLS } from "./types.ts";

/** The references read at once, which is also the number of records one dry run checks. */
export const PAGE_SIZE = 200;

const HOURS_PER_DAY = 24;

export type DueDeps = {
	datasets: Pick<DatasetConsumer, "all" | "list" | "purge" | "titles">;
	protocols: Pick<ProtocolReader, "get">;
	/** Which of these protocols are under a legal hold. */
	held(protocolIds: readonly string[]): Promise<Set<string>>;
	/** The person an id stands for now: the one they were merged into, else the same id. */
	personOf(personId: string): Promise<string>;
	now: () => Temporal.Instant;
};

/** The instant that lies `days` times 24 hours before `now`. */
export function daysBefore(
	now: Temporal.Instant,
	days: number,
): Temporal.Instant {
	return now.subtract({ hours: days * HOURS_PER_DAY });
}

/**
 * The age that applies to a record of these meeting types and this status, or undefined when it is kept. A rule
 * for a meeting type replaces the general one. A record of several types is kept as long as any of them asks.
 */
export function daysFor(
	policies: readonly Policy[],
	typeIds: readonly string[],
	status: PolicyStatus | "",
): number | undefined {
	const own = policies.filter((policy) => policy.status === status);
	const general = own.find((policy) => policy.typeId === "");
	const applying = (typeIds.length > 0 ? typeIds : [""]).map(
		(typeId) => own.find((policy) => policy.typeId === typeId) ?? general,
	);
	let longest = 0;
	for (const policy of applying) {
		if (policy === undefined || policy.days === null) return undefined;
		longest = Math.max(longest, policy.days);
	}
	return longest;
}

/**
 * Every person some dataset names as an owner, other than the registry of people itself. A log does not count: it
 * would keep everyone it mentions until its own entries are gone. Data keeps the id it was written with, so a person
 * who was merged counts for the one they were merged into.
 */
export async function referencedPeople({
	datasets,
	personOf,
}: Pick<DueDeps, "datasets" | "personOf">): Promise<Set<string>> {
	const found = new Set<string>();
	for (const { key, owners } of datasets.all()) {
		if (key === PEOPLE || EXEMPT[key] === "log") continue;
		if (!owners.includes("person")) continue;
		let cursor: string | undefined;
		do {
			const page = await datasets.list(key, {
				limit: PAGE_SIZE,
				...(cursor === undefined ? {} : { cursor }),
			});
			for (const ref of page.refs) {
				for (const id of ref.owners.person ?? []) found.add(id);
			}
			cursor = page.cursor;
		} while (cursor !== undefined);
	}
	for (const id of [...found]) found.add(await personOf(id));
	return found;
}

export type DuePage = {
	/** The due records of this page, in the dataset's order. */
	ids: string[];
	/** Where the next page starts; absent after the last one. */
	cursor?: string;
};

/**
 * The pages of a dataset's due records, from `after` on. The holds are read for each page, so one that is set
 * while a run works counts from the next page on.
 */
export async function* duePages(
	deps: DueDeps,
	dataset: DatasetInfo,
	policies: readonly Policy[],
	after?: string,
): AsyncGenerator<DuePage> {
	const ages = policies.flatMap(({ days }) => (days === null ? [] : [days]));
	if (ages.length === 0) return;
	const now = deps.now();
	const olderThan = daysBefore(now, Math.min(...ages));
	const referenced =
		dataset.key === PEOPLE ? await referencedPeople(deps) : new Set<string>();

	/** Whether the policy that applies to the record says it is old enough. */
	async function oldEnough(ref: DatasetRef): Promise<boolean> {
		let status: PolicyStatus | "" = "";
		if (dataset.key === PROTOCOLS) {
			const summary = await deps.protocols.get(ref.id);
			if (summary === undefined || summary.status === "publishing") {
				return false;
			}
			status = summary.status;
		}
		const days = daysFor(policies, ref.owners.meetingType ?? [], status);
		return (
			days !== undefined &&
			Temporal.Instant.compare(ref.at, daysBefore(now, days)) < 0
		);
	}

	let cursor = after;
	do {
		const page = await deps.datasets.list(dataset.key, {
			limit: PAGE_SIZE,
			olderThan,
			...(cursor === undefined ? {} : { cursor }),
		});
		const held = await deps.held(
			page.refs.flatMap((ref) => ref.owners.protocol ?? []),
		);
		const candidates: string[] = [];
		for (const ref of page.refs) {
			if (ref.owners.protocol?.some((id) => held.has(id))) continue;
			if (referenced.has(ref.id)) continue;
			if (await oldEnough(ref)) candidates.push(ref.id);
		}
		// The dataset itself knows more refusals: an account that is signed in, a person who is still active.
		const purgeable = new Set(
			candidates.length === 0
				? []
				: await deps.datasets.purge(dataset.key, {
						ids: candidates,
						actor: { kind: "system" },
						dryRun: true,
					}),
		);
		cursor = page.cursor;
		yield {
			ids: candidates.filter((id) => purgeable.has(id)),
			...(cursor === undefined ? {} : { cursor }),
		};
	} while (cursor !== undefined);
}
