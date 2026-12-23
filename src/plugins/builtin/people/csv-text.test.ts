import { describe, expect, it, vi } from "vitest";
import { CSV_FILE_ERRORS } from "./csv.ts";
import { ROW_REASONS, ROW_STATUSES } from "./csv-import.ts";
import {
	type CsvFailureCode,
	detailsText,
	fileErrorText,
	statusText,
} from "./csv-text.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json", {
		with: { type: "json" },
	});
	return englishMessages(texts);
});

describe("the texts of a CSV import", () => {
	it("has a different text for every failure of a file", () => {
		const codes: CsvFailureCode[] = [
			...CSV_FILE_ERRORS,
			"conflict",
			"too-large",
			"failed",
		];
		const texts = codes.map((code) => fileErrorText(code, 7));
		expect(new Set(texts).size).toBe(codes.length);
		expect(fileErrorText("malformed", 7)).toContain("row 7");
		expect(fileErrorText("too-many-rows")).toContain("2000");
		expect(fileErrorText("too-large")).toContain("256");
	});

	it("has a different text for every reason and status", () => {
		const texts = ROW_REASONS.map((reason) =>
			detailsText({ reason, detail: "guest" }),
		);
		expect(texts).not.toContain("");
		expect(new Set(texts).size).toBe(ROW_REASONS.length);
		expect(detailsText({ reason: "kind-differs", detail: "guest" })).toContain(
			"Guest",
		);
		expect(detailsText({ reason: "duplicate", detail: "4" })).toBe(
			"Same as row 4",
		);
		expect(new Set(ROW_STATUSES.map(statusText)).size).toBe(4);
	});

	it("names the changed columns and says nothing about a new person", () => {
		expect(detailsText({ changed: ["name", "email"] })).toBe(
			"Changes: name, email",
		);
		expect(detailsText({})).toBe("");
	});
});
