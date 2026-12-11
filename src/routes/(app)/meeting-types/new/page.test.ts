import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the new meeting type page", () => {
	it("is titled New meeting type", () => {
		const data = load({ data: {} } as never) as { title: () => string };
		expect(data.title()).toBe("New meeting type");
	});
});
