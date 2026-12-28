import { getTableConfig, PgDialect, type PgTable } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { file, kind, participant, resolution } from "./schema.ts";
import { STATES } from "./types.ts";

const shapeOf = (table: PgTable) => {
	const { name, schema, foreignKeys, checks, indexes, uniqueConstraints } =
		getTableConfig(table);
	return {
		name: `${schema}.${name}`,
		references: foreignKeys.map((key) => {
			const reference = key.reference();
			return [
				...reference.columns.map((column) => column.name),
				"→",
				getTableConfig(reference.foreignTable).name,
				key.onDelete,
			].join(" ");
		}),
		checks: checks.map((check) => check.name),
		indexes: indexes.map((index) => index.config.name),
		unique: uniqueConstraints.map((constraint) => constraint.name),
	};
};

it("deletes what belongs to a resolution with it, but keeps a resolution without its kind", () => {
	expect(shapeOf(kind)).toEqual({
		name: "plugin_tingbok_circulation.kind",
		references: [],
		checks: [],
		indexes: ["kind_type"],
		unique: [],
	});
	expect(shapeOf(resolution)).toEqual({
		name: "plugin_tingbok_circulation.resolution",
		references: ["kind_id → kind set null"],
		checks: ["resolution_state"],
		indexes: ["resolution_type", "resolution_recorded"],
		unique: [],
	});
	expect(shapeOf(participant)).toEqual({
		name: "plugin_tingbok_circulation.participant",
		references: ["resolution_id → resolution cascade"],
		checks: [],
		indexes: ["participant_current"],
		unique: ["participant_once"],
	});
	expect(shapeOf(file).references).toEqual([
		"resolution_id → resolution cascade",
	]);
});

it("knows every state in the database", () => {
	const [check] = getTableConfig(resolution).checks;
	const text = new PgDialect().sqlToQuery(check!.value).sql;
	for (const state of STATES) expect(text).toContain(`'${state}'`);
});
