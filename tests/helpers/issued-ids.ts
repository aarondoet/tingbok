/*
 * Issues IDs of a plugin's sequence, as the compile does, so that a text may refer to them. A typed ID refers to
 * an existing item only: the compile is the one that gives IDs out, and a test that needs a given number moves the
 * sequence to it and then calls the plugin's own issue function, which records the ID as issued.
 */
import type { Sql } from "postgres";

/**
 * Issues each of `ids` (`M-7`, `T-12`, …) in ascending order. `issue` is the plugin's issue function; it must
 * return the ID it gives out, which must be the number the sequence was moved to.
 */
export async function issueIds(options: {
	admin: Sql;
	sequence: string;
	ids: readonly string[];
	issue: () => Promise<string>;
}): Promise<void> {
	const numbers = [
		...new Set(options.ids.map((id) => Number(id.split("-")[1]))),
	].sort((a, b) => a - b);
	const prefix = options.ids[0]!.split("-")[0];
	for (const number of numbers) {
		// raw-sql: a test moves the plugin's own sequence to the number a text refers to; `false` makes the next value this number.
		await options.admin`SELECT setval(${options.sequence}::regclass, ${number}, false)`;
		const issued = await options.issue();
		if (issued !== `${prefix}-${number}`) {
			throw new Error(`The sequence issued ${issued}, not ${prefix}-${number}`);
		}
	}
}
