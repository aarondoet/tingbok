import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
	todo,
	todoAppearance,
	todoChange,
	todoOccurrence,
	todoReminderLog,
} from "./schema.ts";

/** The names of a table's indexes. */
const indexes = (table: PgTable) =>
	getTableConfig(table).indexes.map((index) => index.config.name);

/** The columns of a table's primary key. */
const primaryKey = (table: PgTable) =>
	getTableConfig(table).primaryKeys.flatMap((key) =>
		key.columns.map((column) => column.name),
	);

describe("the todo tables", () => {
	it("index what the lists filter by and what a todo's history reads", () => {
		expect(indexes(todo)).toEqual(["todo_status", "todo_type_id"]);
		expect(indexes(todoOccurrence)).toEqual(["todo_occurrence_todo_id"]);
		expect(indexes(todoAppearance)).toEqual(["todo_appearance_todo_id"]);
		expect(indexes(todoChange)).toEqual([
			"todo_change_todo_id",
			"todo_change_user_id",
		]);
	});

	it("keep one row per place in a protocol", () => {
		expect(primaryKey(todoOccurrence)).toEqual(["protocol_id", "position"]);
		expect(primaryKey(todoAppearance)).toEqual(["protocol_id", "position"]);
	});

	it("log each scheduled reminder once per todo, date, kind and recipient", () => {
		expect(primaryKey(todoReminderLog)).toEqual([
			"todo_id",
			"anchor",
			"kind",
			"recipient_key",
		]);
	});
});
