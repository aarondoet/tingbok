import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

describe("the plugin admin's page", () => {
	it("is titled Plugins and keeps the data of its server load", () => {
		const data = load({ data: { epoch: 1, plugins: [] } } as never) as {
			title: () => string;
			epoch: number;
		};
		expect(data.title()).toBe("Plugins");
		expect(data.epoch).toBe(1);
	});
});
