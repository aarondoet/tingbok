import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishMessages(texts);
});

import { errorText, refusalReason } from "./errors.ts";
import { handleOptions, pickerOptions } from "./picker.ts";

describe("pickerOptions", () => {
	it("lists people before groups, with handles in the labels and the kind in the value", () => {
		expect(
			pickerOptions({
				people: [
					{ personId: "P-1", displayName: "Jane", handle: "jane" },
					{ personId: "P-2", displayName: "Gerda" },
				],
				groups: [{ groupId: "g", displayName: "Board", handle: "board" }],
			}),
		).toEqual([
			{ value: "person:P-1", label: "Jane (@jane)" },
			{ value: "person:P-2", label: "Gerda" },
			{ value: "group:g", label: "Board (@board)" },
		]);
	});
});

describe("handleOptions", () => {
	it("has the handles as values, and leaves out whoever has none", () => {
		expect(
			handleOptions({
				people: [
					{ displayName: "Jane", handle: "jane" },
					{ displayName: "Gerda" },
				],
				groups: [{ displayName: "Board", handle: "board" }],
			}),
		).toEqual([
			{ value: "jane", label: "Jane (@jane)" },
			{ value: "board", label: "Board (@board)" },
		]);
	});
});

describe("errorText", () => {
	beforeEach(() =>
		setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
	);
	afterEach(() => setContextProvider(() => undefined));

	it("names the handle, lists the denial reasons and falls back for an unknown code", () => {
		expect(errorText("handle-taken", undefined, "jane")).toContain("jane");
		expect(errorText("archive-denied", ["a", "b"])).toContain("a, b");
		expect(errorText("archive-denied")).toBeTruthy();
		expect(errorText("merge-denied", ["paid"])).toContain("paid");
		expect(errorText("forget-denied", ["paid"])).toContain("paid");
		expect(errorText("field-denied", ["No such number"])).toBe(
			"No such number",
		);
		expect(errorText("field-invalid", ["Phone"])).toContain("Phone");
		expect(errorText("field-too-long", ["Phone"])).toContain("Phone");
		expect(errorText("not-found")).toBeTruthy();
		expect(errorText("something-else")).toBe(errorText("another"));
	});

	it("gives another plugin a reason without inputs, in the end a general one", () => {
		const reason = (code: string) => refusalReason({ code, denials: [] }).key;
		expect(reason("merged")).toMatch(/error_merged$/);
		expect(reason("something-else")).toMatch(/error_generic$/);
	});
});
