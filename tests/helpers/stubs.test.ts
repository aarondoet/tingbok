import { describe, expect, it } from "vitest";
import { startFakeMail } from "./fake-mail.ts";
import { startRadicale } from "./radicale.ts";

describe("fixtures that arrive with their plugins", () => {
	it.each([
		["mail", startFakeMail],
		["Radicale", startRadicale],
	])("%s says it is not available yet", async (_name, start) => {
		await expect(start()).rejects.toThrow(/not available yet/);
	});
});
