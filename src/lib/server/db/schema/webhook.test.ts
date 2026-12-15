import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { webhookDelivery } from "./webhook.ts";

describe("the delivery table", () => {
	it("removes a delivery with its endpoint", () => {
		const [key] = getTableConfig(webhookDelivery).foreignKeys;
		expect(key!.reference().foreignTable).toBeDefined();
		expect(key!.onDelete).toBe("cascade");
	});
});
