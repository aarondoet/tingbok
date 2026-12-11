import { expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { statusLabel } from "./status.ts";

useLocale("en");

it("names every status", () => {
	expect(
		["planned", "in-progress", "draft", "publishing", "published"].map(
			statusLabel,
		),
	).toEqual(["Planned", "In progress", "Draft", "Publishing", "Published"]);
});
