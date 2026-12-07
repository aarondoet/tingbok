import { expect, it, vi } from "vitest";
import { load } from "./+layout.server.ts";

vi.mock("#lib/server/version.ts", () => ({ appVersion: "1.2.3" }));
vi.mock("#lib/plugin-runtime/live.ts", () => ({
	currentActivation: () => ({ order: ["builtin:todos"], epoch: 3 }),
}));
vi.mock("#lib/server/i18n.ts", () => ({
	languageOptions: (current: string) => [{ locale: current, label: "x" }],
}));

it("passes the locale, sources, zone, language options, version and no user to the page", async () => {
	const i18n = { locale: "de", sources: [0], epoch: 0 };
	const data = await load({
		locals: { i18n, timeZone: "UTC" },
		url: new URL("http://localhost/de/"),
	} as never);
	expect(data).toEqual({
		i18n,
		timeZone: "UTC",
		languages: [{ locale: "de", label: "x" }],
		version: "1.2.3",
		user: null,
		plugins: ["builtin:todos"],
		epoch: 3,
		path: "/de/",
	});
});

it("passes only the signed-in user's name", async () => {
	const i18n = { locale: "de", sources: [0], epoch: 0 };
	const data = await load({
		locals: {
			i18n,
			timeZone: "UTC",
			user: { id: "u1", name: "Ida", email: "ida@example.org", locale: "de" },
		},
		url: new URL("http://localhost/"),
	} as never);
	expect(data).toMatchObject({ user: { name: "Ida" } });
});
