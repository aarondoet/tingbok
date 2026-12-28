import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { channel, message } from "./schema.ts";

it("keeps the messages with their channel, one for each occasion", () => {
	const channels = getTableConfig(channel);
	expect(channels.schema).toBe("plugin_tingbok_chat");
	expect(channels.checks.map(({ name }) => name)).toEqual(["channel_kind"]);
	const messages = getTableConfig(message);
	expect(messages.uniqueConstraints.map(({ name }) => name)).toEqual([
		"message_once",
	]);
	expect(messages.checks.map(({ name }) => name)).toEqual(["message_state"]);
	const [reference] = messages.foreignKeys;
	expect(reference!.onDelete).toBe("cascade");
	expect(reference!.reference().foreignTable).toBe(channel);
});
