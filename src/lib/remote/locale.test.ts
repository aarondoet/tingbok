import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { LocaleChoice } from "./locale.schema.ts";

const chooseLocale = vi.hoisted(() => vi.fn());
const event = vi.hoisted(() => ({
	cookies: {},
	locals: {},
	url: new URL("http://x/"),
}));
vi.mock("#lib/server/i18n.ts", () => ({ chooseLocale }));
vi.mock("#lib/i18n/generated/messages.js", () => ({
	m: { language_picker_unavailable: () => "unavailable" },
}));
vi.mock("$app/server", () => ({
	// The plugin checks that every export is a remote function (by its internal marker).
	form: (schema: unknown, fn: unknown) => ({
		schema,
		fn,
		__: { type: "form" },
	}),
	getRequestEvent: () => event,
}));
const invalid = vi.hoisted(() =>
	vi.fn(() => {
		throw new Error("invalid");
	}),
);
vi.mock("@sveltejs/kit", () => ({ invalid }));

const { setLocale } = (await import("./locale.remote.ts")) as unknown as {
	setLocale: {
		schema: unknown;
		fn: (
			data: { locale: string },
			issue: { locale: (m: string) => unknown },
		) => void;
	};
};
const issue = { locale: (message: string) => ({ message }) };

describe("LocaleChoice", () => {
	it("requires a non-empty locale", () => {
		expect(v.safeParse(LocaleChoice, { locale: "de" }).success).toBe(true);
		expect(v.safeParse(LocaleChoice, { locale: "" }).success).toBe(false);
		expect(v.safeParse(LocaleChoice, {}).success).toBe(false);
	});
});

describe("setLocale", () => {
	it("validates with LocaleChoice and stores the choice for the request", () => {
		expect(setLocale.schema).toBe(LocaleChoice);
		chooseLocale.mockReturnValueOnce(true);
		setLocale.fn({ locale: "de" }, issue);
		expect(chooseLocale).toHaveBeenCalledWith("de", event);
		expect(invalid).not.toHaveBeenCalled();
	});

	it("reports an unavailable locale on the field", () => {
		chooseLocale.mockReturnValueOnce(false);
		expect(() => setLocale.fn({ locale: "ja" }, issue)).toThrow("invalid");
		expect(invalid).toHaveBeenCalledWith({ message: "unavailable" });
	});
});
