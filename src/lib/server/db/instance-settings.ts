/**
 * Typed access to `instance_setting`. Each key is defined once with a Valibot schema and a
 * fallback; reads and writes validate against it. Every write raises the row's `version`, so a
 * writer that read version n can update with `expectedVersion: n` and learns when someone else
 * wrote in between (compare-and-set) instead of overwriting their change.
 * Who changed a setting belongs in the audit log, written in the same transaction.
 */
import { and, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "./client.ts";
import { instanceSetting } from "./schema/instance-setting.ts";

export type Executor = Database | Transaction;

export type InstanceSetting<T> = {
	key: string;
	schema: v.GenericSchema<unknown, T>;
	/** The value while nothing is stored. */
	fallback: T;
};

export function defineInstanceSetting<T>(
	key: string,
	schema: v.GenericSchema<unknown, T>,
	fallback: T,
): InstanceSetting<T> {
	return { key, schema, fallback };
}

export class InstanceSettingError extends Error {
	constructor(
		readonly key: string,
		readonly issues: v.BaseIssue<unknown>[],
	) {
		super(
			`The stored instance setting "${key}" is invalid: ${issues.map((issue) => issue.message).join("; ")}`,
		);
		this.name = "InstanceSettingError";
	}
}

/** The setting's value and version (0 while nothing is stored, with the fallback as value). */
export async function readInstanceSetting<T>(
	db: Executor,
	setting: InstanceSetting<T>,
): Promise<{ value: T; version: number }> {
	const row = await db.query.instanceSetting.findFirst({
		where: { key: setting.key },
	});
	if (!row) return { value: setting.fallback, version: 0 };
	const result = v.safeParse(setting.schema, row.value);
	if (!result.success)
		throw new InstanceSettingError(setting.key, result.issues);
	return { value: result.output, version: row.version };
}

export type WriteResult =
	| { ok: true; version: number }
	/** Someone else wrote first; `version` is the stored one now (0: not stored). */
	| { ok: false; version: number };

/**
 * Validates and stores a value. Without `expectedVersion` it overwrites whatever is stored; with
 * it, it writes only if the stored version is still that one (0: nothing stored yet).
 * Throws `v.ValiError` for an invalid value.
 */
export async function writeInstanceSetting<T>(
	db: Executor,
	setting: InstanceSetting<T>,
	value: T,
	{
		expectedVersion,
		now = Temporal.Now.instant(),
	}: { expectedVersion?: number; now?: Temporal.Instant } = {},
): Promise<WriteResult> {
	const stored = v.parse(setting.schema, value) as unknown;
	const insert = db
		.insert(instanceSetting)
		.values({ key: setting.key, value: stored, updatedAt: now });
	let rows: { version: number }[];
	if (expectedVersion === undefined) {
		// raw-sql: `version + 1` in the same statement, so concurrent writes never lose a step.
		rows = await insert
			.onConflictDoUpdate({
				target: instanceSetting.key,
				set: {
					value: stored,
					version: sql`${instanceSetting.version} + 1`,
					updatedAt: now,
				},
			})
			.returning({ version: instanceSetting.version });
	} else if (expectedVersion === 0) {
		rows = await insert
			.onConflictDoNothing()
			.returning({ version: instanceSetting.version });
	} else {
		rows = await db
			.update(instanceSetting)
			.set({ value: stored, version: expectedVersion + 1, updatedAt: now })
			.where(
				and(
					eq(instanceSetting.key, setting.key),
					eq(instanceSetting.version, expectedVersion),
				),
			)
			.returning({ version: instanceSetting.version });
	}
	if (rows.length === 1) return { ok: true, version: rows[0]!.version };
	const current = await db.query.instanceSetting.findFirst({
		where: { key: setting.key },
		columns: { version: true },
	});
	return { ok: false, version: current?.version ?? 0 };
}
