import { expect, it, vi } from "vitest";
import { load } from "./+layout.server.ts";

vi.mock("#lib/server/i18n.ts", () => ({
	languageOptions: (current: string) => [{ locale: current, label: "x" }],
}));

it("passes the locale, sources, zone and language options to the page", async () => {
	const i18n = { locale: "de", sources: [0], epoch: 0 };
	const data = await load({ locals: { i18n, timeZone: "UTC" } } as never);
	expect(data).toEqual({
		i18n,
		timeZone: "UTC",
		languages: [{ locale: "de", label: "x" }],
	});
});
