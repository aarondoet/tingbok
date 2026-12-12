import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
	handleClaim,
	person,
	peopleGroup,
	peopleGroupMember,
} from "./schema.ts";

describe("the schema", () => {
	it("declares the indexes, checks and references of each table", () => {
		const people = getTableConfig(person);
		expect(people.indexes.map((index) => index.config.name).sort()).toEqual([
			"person_merged_into",
			"person_user_id",
		]);
		expect(people.checks).toHaveLength(3);
		expect(getTableConfig(peopleGroup).columns.length).toBeGreaterThan(5);
		const members = getTableConfig(peopleGroupMember);
		expect(members.primaryKeys).toHaveLength(1);
		expect(members.indexes).toHaveLength(1);
		expect(members.foreignKeys).toHaveLength(2);
		for (const key of members.foreignKeys) key.reference();
		expect(getTableConfig(handleClaim).checks).toHaveLength(1);
	});
});
