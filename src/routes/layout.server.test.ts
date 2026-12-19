import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SEO_SETTINGS } from "#lib/seo/settings.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { load } from "./+layout.server.ts";

useLocale("de");

vi.mock("#lib/server/version.ts", () => ({ appVersion: "1.2.3" }));
vi.mock("#lib/plugin-runtime/live.ts", () => ({
	currentActivation: () => ({ order: ["builtin:todos"], epoch: 3 }),
}));
const seoSettings = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/seo/index.ts", async () => ({
	...(await vi.importActual<typeof import("#lib/server/seo/head.ts")>(
		"#lib/server/seo/head.ts",
	)),
	seoSettings,
}));
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ publicUrl: "https://t.example.org" }),
}));
vi.mock("#lib/server/i18n.ts", () => ({
	languageOptions: (current: string) => [{ locale: current, label: "x" }],
}));

const availabilityAnswers = vi.hoisted(() =>
	vi.fn(async () => ({ "builtin:printer/jobs": true })),
);
vi.mock("#lib/plugin-runtime/availability.ts", () => ({ availabilityAnswers }));

const policy = vi.hoisted(() => ({ can: vi.fn() }));
vi.mock("#lib/server/permissions/request.ts", () => ({
	actorOf: (locals: { user?: { id: string } }) => ({
		kind: "user",
		id: locals.user?.id,
		groups: [],
	}),
	requestPolicy: async () => policy,
}));

beforeEach(() => {
	seoSettings.mockResolvedValue({ value: DEFAULT_SEO_SETTINGS, version: 0 });
});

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
		adminSections: [],
		availability: {},
		plugins: ["builtin:todos"],
		epoch: 3,
		path: "/de/",
		siteName: "Tingbok",
		// Every page is noindex and unfurls as the site until its own load says otherwise.
		seo: expect.objectContaining({
			title: undefined,
			robots: "noindex, nofollow",
			canonical: "https://t.example.org/de/",
			description: "Sitzungsprotokolle und Tagesordnungen.",
		}),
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

it("lists the administration sections the signed-in user may open", async () => {
	policy.can.mockImplementation(
		(_actor: unknown, permission: string) => permission === "core:audit.read",
	);
	const data = await load({
		locals: {
			i18n: { locale: "de", sources: [0], epoch: 0 },
			timeZone: "UTC",
			user: { id: "u1", name: "Ida", email: "ida@example.org", locale: "de" },
		},
		url: new URL("http://localhost/"),
	} as never);
	expect(data).toMatchObject({ adminSections: ["audit"] });
});

it("sends the plugins' availability answers to the signed-in user only", async () => {
	const signedIn = await load({
		locals: {
			i18n: { locale: "de", sources: [0], epoch: 0 },
			timeZone: "UTC",
			user: { id: "u1", name: "Ida", email: "ida@example.org", locale: "de" },
		},
		url: new URL("http://localhost/"),
	} as never);
	expect(signedIn).toMatchObject({
		availability: { "builtin:printer/jobs": true },
	});
	expect(availabilityAnswers).toHaveBeenCalledWith(
		expect.objectContaining({ kind: "user", id: "u1" }),
	);
	availabilityAnswers.mockClear();
	const visitor = await load({
		locals: { i18n: { locale: "de", sources: [0], epoch: 0 }, timeZone: "UTC" },
		url: new URL("http://localhost/"),
	} as never);
	expect(visitor).toMatchObject({ availability: {} });
	expect(availabilityAnswers).not.toHaveBeenCalled();
});
