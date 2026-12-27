import * as v from "valibot";
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/english.ts";
import { printerSetting } from "./manifest.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

it("asks for an IPP address, unless a plugin connects the printer", () => {
	const accepts = (printer: { uri: string; transport?: string }) =>
		v.is(printerSetting, {
			id: "office",
			name: "Office",
			defaults: {},
			userOverridable: [],
			...printer,
		});
	expect(accepts({ uri: "ipps://office.example/ipp/print" })).toBe(true);
	expect(accepts({ uri: "https://office.example" })).toBe(false);
	expect(accepts({ uri: "" })).toBe(false);
	expect(accepts({ uri: "", transport: "example:cloud/api" })).toBe(true);
	expect(accepts({ uri: "42", transport: "" })).toBe(false);
});
