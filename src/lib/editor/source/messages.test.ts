import { describe, expect, it } from "vitest";
import { messageText } from "./messages.ts";

const en = { locale: "en", timeZone: "UTC" };

describe("messageText", () => {
	it("renders a message with its inputs", () => {
		expect(messageText("source_editor_problems", en, { count: 3 })).toContain(
			"3",
		);
	});

	it("renders a message without inputs", () => {
		expect(messageText("source_editor_expanded", en)).toBe(
			"The line was expanded",
		);
	});

	it("shows the key of an unknown message rather than nothing", () => {
		expect(messageText("no_such_message_key", en)).toBe("no_such_message_key");
	});
});
