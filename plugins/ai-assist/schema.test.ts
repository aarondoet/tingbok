import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import * as schema from "./schema.ts";

it("lets everything go with the recording or the suggestion it belongs to", () => {
	const { part, passage, recording, start, suggestion, task } = schema;
	const parents = [part, passage, start, task].map((table) => {
		const { schema: name, foreignKeys } = getTableConfig(table);
		expect(name).toBe("plugin_tingbok_ai-assist");
		return foreignKeys.map((key) => {
			expect(key.onDelete).toBe("cascade");
			return key.reference().foreignTable;
		});
	});
	expect(parents).toEqual([
		[recording],
		[part],
		[passage],
		[recording, suggestion],
	]);
});

it("keeps one suggestion for each item, and finds the recordings of a protocol", () => {
	const suggestions = getTableConfig(schema.suggestion);
	expect(suggestions.uniqueConstraints.map(({ name }) => name)).toEqual([
		"suggestion_item",
	]);
	expect(suggestions.checks.map(({ name }) => name)).toEqual([
		"suggestion_source",
	]);
	expect(getTableConfig(schema.task).checks.map(({ name }) => name)).toEqual([
		"task_kind",
	]);
	expect(
		getTableConfig(schema.recording).indexes.map(({ config }) => config.name),
	).toEqual(["recording_protocol"]);
});
