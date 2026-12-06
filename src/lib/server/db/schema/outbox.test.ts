import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { eventOutbox, outboxDelivery } from "./outbox.ts";

describe("the outbox schema", () => {
	it("deletes a delivery with its event", () => {
		const [key] = getTableConfig(outboxDelivery).foreignKeys;
		expect([key!.reference().foreignTable, key!.onDelete]).toEqual([
			eventOutbox,
			"cascade",
		]);
	});
});
