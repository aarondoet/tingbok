import { describe, expect, it } from "vitest";
import { localized } from "./settings.ts";

describe("localized", () => {
	it("prefers the exact tag, then the language, else nothing", () => {
		const value = { en: "English", "de-AT": "Österreichisch", de: "Deutsch" };
		expect(localized(undefined, "en")).toBeUndefined();
		expect(localized(value, "de-AT")).toBe("Österreichisch");
		expect(localized(value, "en-GB")).toBe("English");
		expect(localized(value, "fr")).toBeUndefined();
		expect(localized({ en: "" }, "en")).toBeUndefined();
	});
});
