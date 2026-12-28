import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
	account,
	attendee,
	calendar,
	calendarEvent,
	feedToken,
	kindSetting,
	link,
	signIn,
	sourceEvent,
	task,
} from "./schema.ts";

describe("the calendar schema", () => {
	it("declares the indexes, checks and references of every table", () => {
		const tables = [
			account,
			calendar,
			sourceEvent,
			attendee,
			link,
			task,
			kindSetting,
			feedToken,
			calendarEvent,
			signIn,
		];
		for (const table of tables) {
			const config = getTableConfig(table);
			expect(config.columns.length).toBeGreaterThan(0);
			for (const index of config.indexes)
				expect(index.config.name).toBeTruthy();
			for (const check of config.checks) expect(check.name).toBeTruthy();
			for (const key of config.foreignKeys) {
				expect(key.reference().columns.length).toBeGreaterThan(0);
			}
		}
		expect(getTableConfig(account).checks.map((c) => c.name)).toContain(
			"calendar_account_scope",
		);
		expect(getTableConfig(task).checks.map((c) => c.name)).toContain(
			"calendar_task_kind",
		);
		expect(getTableConfig(calendar).indexes.map((i) => i.config.name)).toEqual(
			expect.arrayContaining(["calendar_href_idx", "calendar_default_idx"]),
		);
		expect(getTableConfig(sourceEvent).indexes).toHaveLength(2);
		expect(getTableConfig(attendee).checks.map((c) => c.name)).toEqual([
			"calendar_attendee_who",
			"calendar_attendee_reply",
		]);
		expect(getTableConfig(kindSetting).primaryKeys).toHaveLength(1);
		expect(getTableConfig(feedToken).indexes.map((i) => i.config.name)).toEqual(
			["calendar_feed_token_hash_idx"],
		);
		expect(getTableConfig(link).foreignKeys).toHaveLength(2);
		expect(
			getTableConfig(calendarEvent).indexes.map((i) => i.config.name),
		).toEqual([
			"calendar_event_target_idx",
			"calendar_event_calendar_start_idx",
		]);
		expect(getTableConfig(calendarEvent).foreignKeys).toHaveLength(1);
		expect(getTableConfig(task).foreignKeys).toHaveLength(2);
	});
});
