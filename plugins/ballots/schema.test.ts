import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { ballot, namedVote, spentToken, voter } from "./schema.ts";

/** The columns, and the columns that point at another table. */
const shapeOf = (table: PgTable) => {
	const { name, schema, columns, foreignKeys, checks, indexes } =
		getTableConfig(table);
	return {
		name: `${schema}.${name}`,
		columns: columns.map((column) => column.name),
		times: columns
			.filter((column) => column.getSQLType().startsWith("timestamp"))
			.map((column) => column.name),
		references: foreignKeys.map((key) => {
			const reference = key.reference();
			return [
				...reference.columns.map((column) => column.name),
				"→",
				getTableConfig(reference.foreignTable).name,
			].join(" ");
		}),
		checks: checks.map((check) => check.name),
		indexes: indexes.map((index) => index.config.name),
	};
};

it("holds one open ballot for each subject", () => {
	const shape = shapeOf(ballot);
	expect(shape.name).toBe("plugin_tingbok_ballots.ballot");
	expect(shape.times).toEqual(["opened_at", "closes_at", "closed_at"]);
	expect(shape.indexes).toEqual([
		"ballot_open_motion",
		"ballot_open_subject",
		"ballot_protocol",
	]);
	expect(shape.checks).toEqual([
		"ballot_subject",
		"ballot_options",
		"ballot_changeable",
		"ballot_mode",
		"ballot_state",
		"ballot_key",
	]);
});

it("counts the votes in the one row of the ballot, also for options of another plugin", () => {
	const { columns } = shapeOf(ballot);
	expect(
		columns.filter((name) => /option|for|against|abstain/.test(name)),
	).toEqual([
		"for",
		"against",
		"abstain",
		"options",
		"option_counts",
		"option_weights",
	]);
});

/*
 * The heart of the secret ballot (ADR 0079): a new column here needs a second look, because it might join the
 * people who voted to what was voted.
 */
it("has nothing that joins a voter to a vote of a secret ballot, and no times", () => {
	expect(shapeOf(spentToken)).toEqual({
		name: "plugin_tingbok_ballots.spent_token",
		columns: ["ballot_id", "token"],
		times: [],
		references: ["ballot_id → ballot"],
		checks: [],
		indexes: [],
	});
	expect(shapeOf(voter)).toEqual({
		name: "plugin_tingbok_ballots.voter",
		columns: [
			"ballot_id",
			"person_id",
			"heads",
			"weight",
			"represented",
			"issued",
		],
		times: [],
		references: ["ballot_id → ballot"],
		checks: [],
		indexes: [],
	});
	expect(shapeOf(namedVote)).toMatchObject({
		columns: ["id", "ballot_id", "person_id", "option", "by_editor"],
		times: [],
		references: ["ballot_id person_id → voter"],
	});
});
