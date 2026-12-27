import { expect, it } from "vitest";
import { namedLanguages } from "./language-names.ts";

it("names each language in the language itself", () => {
	expect(namedLanguages(["en", "de", "fr"])).toEqual([
		{ tag: "en", label: "English" },
		{ tag: "de", label: "Deutsch" },
		{ tag: "fr", label: "français" },
	]);
});
