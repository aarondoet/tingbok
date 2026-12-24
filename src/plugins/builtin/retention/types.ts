/** The grace period without a setting: the days between marking a record and purging it. */
export const DEFAULT_GRACE_DAYS = 30;

/** The longest age and grace period, a hundred years. */
export const MAX_DAYS = 36_500;

/** The datasets whose records the plugin treats in a way of their own. */
export const PROTOCOLS = "core/protocols";
export const PEOPLE = "builtin:people/people";

/** The statuses a protocol policy is given for. A protocol that is being published is never purged. */
export const POLICY_STATUSES = [
	"planned",
	"in-progress",
	"draft",
	"published",
] as const;

export type PolicyStatus = (typeof POLICY_STATUSES)[number];

/** One rule of a dataset: for one meeting type or for all, and for protocols for one status. */
export interface Policy {
	/** Empty for every meeting type without a rule of its own. */
	typeId: string;
	/** Empty for a dataset without statuses. */
	status: PolicyStatus | "";
	/** The age in days after which a record is due; null keeps the records of this meeting type. */
	days: number | null;
}

/** What a run did with one dataset. */
export interface DatasetCounts {
	/** Records that became due and were marked. */
	marked: number;
	/** Records whose grace period had passed and that were purged. */
	purged: number;
	/** Marks removed because the record is no longer due, or is gone. */
	released: number;
	/** Records whose purge failed; the next run tries them again. */
	failed: number;
	/** Whether the dataset could not be read to the end. */
	error?: true;
}

export type RunCounts = Record<string, DatasetCounts>;
