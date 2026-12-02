import { expect, it } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { errorTexts } from "./errors.ts";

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
