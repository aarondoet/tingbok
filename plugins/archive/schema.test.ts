import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { entry, target, upload } from "./schema.ts";

it("keeps each file once for each target, and a path for one protocol", () => {
	const targets = getTableConfig(target);
	expect(targets.schema).toBe("plugin_tingbok_archive");
	expect(targets.checks.map(({ name }) => name)).toEqual([
		"target_kind",
		"target_version",
		"target_correction",
	]);
	const entries = getTableConfig(entry);
	expect(entries.uniqueConstraints.map(({ name }) => name)).toEqual([
		"entry_base",
	]);
	expect(entries.primaryKeys[0]!.columns.map(({ name }) => name)).toEqual([
		"target_id",
		"protocol_id",
	]);
	const uploads = getTableConfig(upload);
	expect(uploads.uniqueConstraints.map(({ name }) => name)).toEqual([
		"upload_once",
	]);
	expect(uploads.checks.map(({ name }) => name)).toEqual([
		"upload_state",
		"upload_moment",
	]);
	for (const [table, parent] of [
		[entries, target],
		[uploads, entry],
	] as const) {
		const [reference] = table.foreignKeys;
		expect(reference!.onDelete).toBe("cascade");
		expect(reference!.reference().foreignTable).toBe(parent);
	}
});
