import { expect, it } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { SERVICE_PROBLEMS, USE_PROBLEMS } from "./actions.ts";
import { errorText, problemText, sourceText, useText } from "./labels.ts";
import { SOURCES } from "./types.ts";

useLocale("en");

it("has a text for every code", () => {
	const texts = [
		...SERVICE_PROBLEMS.map(problemText),
		...USE_PROBLEMS.map(useText),
		errorText("status-401"),
		errorText("gone"),
	];
	for (const text of texts) expect(text).toMatch(/^[A-Z].+/);
	expect(SOURCES.map(sourceText)).toEqual(["transcript", "notes"]);
	expect(errorText("status-418")).toContain("418");
});
