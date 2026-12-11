/**
 * Typed access to `user_setting`: the core settings of one user (SPEC 7.1, 10.1). Each key is defined
 * once with a Valibot schema and a fallback. A stored value that no longer passes its schema reads as
 * the fallback, so a page keeps working; a write validates the value first and raises the row's version.
 */
import { sql } from "drizzle-orm";
import * as v from "valibot";
import type { Database, Transaction } from "./client.ts";
import { userSetting } from "./schema/user-setting.ts";

export type Executor = Database | Transaction;

export type UserSetting<T> = {
	key: string;
	schema: v.GenericSchema<unknown, T>;
	/** The value while nothing is stored, or when the stored one is invalid. */
	fallback: T;
};

export function defineUserSetting<T>(
	key: string,
	schema: v.GenericSchema<unknown, T>,
	fallback: T,
): UserSetting<T> {
	return { key, schema, fallback };
}

/** The setting's value for one user (the fallback while nothing valid is stored). */
export async function readUserSetting<T>(
	db: Executor,
	userId: string,
	setting: UserSetting<T>,
): Promise<T> {
	const row = await db.query.userSetting.findFirst({
		where: { userId, key: setting.key },
		columns: { value: true },
	});
	if (!row) return setting.fallback;
	const result = v.safeParse(setting.schema, row.value);
	return result.success ? result.output : setting.fallback;
}

/** Validates and stores a user's value; the row's version grows with every write. */
export async function writeUserSetting<T>(
	db: Executor,
	userId: string,
	setting: UserSetting<T>,
	value: T,
): Promise<void> {
	const stored = v.parse(setting.schema, value) as unknown;
	// raw-sql: `version + 1` in the same statement, so concurrent writes never lose a step.
	await db
		.insert(userSetting)
		.values({ userId, key: setting.key, value: stored })
		.onConflictDoUpdate({
			target: [userSetting.userId, userSetting.key],
			set: {
				value: stored,
				version: sql`${userSetting.version} + 1`,
				updatedAt: sql`now()`,
			},
		});
}
