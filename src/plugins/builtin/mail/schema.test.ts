import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { delivery } from "./schema.ts";

describe("the delivery table", () => {
	it("has the indexes of the send job and the log, and the check constraints of its states", () => {
		const config = getTableConfig(delivery);
		expect(config.indexes.map((index) => index.config.name)).toEqual([
			"mail_delivery_state_idx",
			"mail_delivery_created_idx",
		]);
		expect(config.checks.map((check) => check.name)).toEqual(
			expect.arrayContaining(["mail_delivery_state", "mail_delivery_kind"]),
		);
	});
});
