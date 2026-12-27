/*
 * The rules and counts of `builtin:retention`, and its public types: what other plugins read through
 * `ctx.plugins.get("builtin:retention")`.
 */
import type { HookSpec } from "@tingbok/plugin-sdk";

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
	/** Records a plugin objected to purging; the next run asks again. Absent in runs before B29, and for none. */
	kept?: number;
	/** Whether the dataset could not be read to the end. */
	error?: true;
}

export type RunCounts = Record<string, DatasetCounts>;

/** A record that a run is about to purge. */
export interface RecordToPurge {
	/** The dataset's key, `<plugin>/<name>` or `core/<name>`. */
	dataset: string;
	recordId: string;
}

/** The records a run purged from one dataset. */
export interface RecordsPurged {
	dataset: string;
	recordIds: string[];
}

/** A legal hold that was set or lifted. */
export interface HoldChanged {
	protocolId: string;
	/** The plugin whose hold it is; absent for one of an administrator. */
	pluginId?: string;
}

/**
 * The server-side exports of `builtin:retention`. Each plugin has holds of its own beside those of the
 * administrators, and a protocol is held as long as one of them is there.
 */
export interface RetentionExports {
	/**
	 * Puts a protocol under a legal hold of the calling plugin, with a reason (trimmed, 1 to 500 characters, else it
	 * throws) that administrators read. A hold the plugin has already set stays as it is. `held` is false when there is
	 * no such protocol. Only for whoever may manage the retention, and at system level.
	 */
	holdSet(input: {
		protocolId: string;
		reason: string;
	}): Promise<{ held: boolean }>;
	/**
	 * Lifts the hold of the calling plugin; those of others stay. `lifted` is false when it had none. Only for whoever
	 * may manage the retention, and at system level.
	 */
	holdLift(protocolId: string): Promise<{ lifted: boolean }>;
	/** Whether anyone holds the protocol. Only for whoever may edit it or manage the retention, and at system level. */
	isHeld(protocolId: string): Promise<boolean>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:retention": RetentionExports;
	}
	interface PluginHookPoints {
		/**
		 * Before a run purges a record whose grace period has passed. `HookAbort` with a reason keeps it: it stays
		 * marked, the administrators read the reason, and the next run asks again. A handler that fails keeps the record
		 * too. Asked for each record, and when the list of marked records is shown, so it must be quick and change
		 * nothing. Deletions by hand do not come through here.
		 */
		"builtin:retention/record.before-purge": HookSpec<RecordToPurge, "before">;
	}
	interface PluginEvents {
		/**
		 * A run purged records: they are gone, or a person is forgotten. It is emitted after the purge, which commits by
		 * itself, so an instance that stops between the two never reports it.
		 */
		"builtin:retention/records.purged": RecordsPurged;
		"builtin:retention/hold.set": HoldChanged;
		"builtin:retention/hold.lifted": HoldChanged;
	}
}
