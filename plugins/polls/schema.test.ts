import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { participant, poll } from "./schema.ts";
import { KINDS } from "./types.ts";

it("deletes the answers with their poll, and finds polls by their people", () => {
	const { foreignKeys, indexes } = getTableConfig(participant);
	expect(
		foreignKeys.map((key) => {
			const { columns, foreignTable } = key.reference();
			return [
				columns[0]!.name,
				getTableConfig(foreignTable).name,
				key.onDelete,
			];
		}),
	).toEqual([["poll_id", "poll", "cascade"]]);
	expect(indexes.map(({ config }) => config.name)).toEqual([
		"participant_poll",
		"participant_person",
	]);
	expect(getTableConfig(poll).indexes.map(({ config }) => config.name)).toEqual(
		["poll_owner"],
	);
});

it("knows every kind in the database", () => {
	const [kinds, anonymous] = getTableConfig(poll).checks;
	const text = new PgDialect().sqlToQuery(kinds!.value).sql;
	for (const kind of KINDS) expect(text).toContain(`'${kind}'`);
	expect(anonymous!.name).toBe("poll_anonymous");
});
