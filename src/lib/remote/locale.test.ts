import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { snapshot } from "../../../tests/helpers/permissions.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { corePermissions } from "#lib/server/permissions/core.ts";
import { createPolicy } from "#lib/server/permissions/policy.ts";
import { buildRegistry } from "#lib/server/permissions/registry.ts";
import { LocaleChoice } from "./locale.schema.ts";

const chooseLocale = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/i18n.ts", () => ({ chooseLocale }));
vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
vi.mock("#lib/server/permissions/index.ts", () => ({
	loadPolicy: async () =>
		createPolicy({
			registry: buildRegistry([corePermissions]),
			types: snapshot({}),
			adminGroup: "admin",
		}),
}));

const { setLocale } = await import("./locale.remote.ts");

useLocale("en");

describe("LocaleChoice", () => {
	it("requires a non-empty locale", () => {
		expect(v.safeParse(LocaleChoice, { locale: "de" }).success).toBe(true);
		expect(v.safeParse(LocaleChoice, { locale: "" }).success).toBe(false);
		expect(v.safeParse(LocaleChoice, {}).success).toBe(false);
	});
});

describe("setLocale", () => {
	it("lets anyone, anonymous visitors included, store the choice for the request", async () => {
		chooseLocale.mockReturnValueOnce(true);
		expect(await submitForm(setLocale, { locale: "de" })).toEqual({
			result: undefined,
		});
		expect(chooseLocale).toHaveBeenCalledWith(
			"de",
			expect.objectContaining({ locals: {} }),
		);
	});

	it("reports an unavailable locale on the field", async () => {
		chooseLocale.mockReturnValueOnce(false);
		expect(await submitForm(setLocale, { locale: "ja" })).toEqual({
			issues: [
				{
					message: "This language is not available.",
					path: ["locale"],
				},
			],
		});
	});

	it("reports an empty choice before doing anything", async () => {
		chooseLocale.mockClear();
		expect((await submitForm(setLocale, { locale: "" })).issues).toHaveLength(
			1,
		);
		expect(chooseLocale).not.toHaveBeenCalled();
	});
});
