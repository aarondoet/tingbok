import { describe, expect, it } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { errorTexts, failureText } from "./errors.ts";

useLocale("en");

const resolved = (status: number) => {
	const { title, text } = errorTexts(status);
	return [title(), text()];
};

it.each([
	[404, "Page not found", /does not exist/],
	[403, "No access", /not allowed/],
	[500, "Something went wrong", /could not complete/],
	[503, "Something went wrong", /could not complete/],
	[400, "The request failed", /could not handle/],
	[405, "The request failed", /could not handle/],
])("gives status %i its own texts", (status, title, text) => {
	const [actualTitle, actualText] = resolved(status);
	expect(actualTitle).toBe(title);
	expect(actualText).toMatch(text);
});

describe("failureText", () => {
	useLocale("en");

	it("shows the message a typed error carries", () => {
		expect(
			failureText({
				status: 409,
				body: { code: "hook-aborted", message: "The calendar is full." },
			}),
		).toBe("The calendar is full.");
	});

	it("shows the status text when the body has no message", () => {
		expect(failureText({ status: 404, body: { code: "x" } })).toBe(
			resolved(404)[1],
		);
		expect(failureText({ status: 500, body: { message: 3 } })).toBe(
			resolved(500)[1],
		);
	});

	it("shows the generic text for a failure without a status", () => {
		expect(failureText(new TypeError("network"))).toBe(resolved(0)[1]);
		expect(failureText(undefined)).toBe(resolved(0)[1]);
		expect(failureText("oops")).toBe(resolved(0)[1]);
	});
});
