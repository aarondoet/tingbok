import type { Cookies, RequestEvent } from "@sveltejs/kit";
import type { ResolveOptions } from "@sveltejs/kit/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeBitset } from "#lib/i18n/locales.ts";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";
import {
	activeSources,
	availableLocales,
	chooseLocale,
	handleLocale,
	LOCALE_COOKIE,
	languageOptions,
	provideRequestContext,
} from "./i18n.ts";

const getRequestEvent = vi.hoisted(() => vi.fn());
vi.mock("$app/server", () => ({ getRequestEvent }));

afterEach(() => {
	setContextProvider(() => undefined);
	vi.unstubAllEnvs();
});

function event({
	cookie,
	acceptLanguage,
	user,
}: {
	cookie?: string;
	acceptLanguage?: string;
	user?: App.Locals["user"];
}) {
	const headers = new Headers(
		acceptLanguage ? { "accept-language": acceptLanguage } : {},
	);
	return {
		locals: { user } as App.Locals,
		cookies: {
			get: (name: string) => (name === LOCALE_COOKIE ? cookie : undefined),
		},
		request: new Request("http://localhost/", { headers }),
	} as unknown as RequestEvent;
}

async function handle(
	e: RequestEvent,
	html = '<html lang="%lang%" dir="%dir%">',
) {
	let page = "";
	await handleLocale({
		event: e,
		resolve: async (_event: unknown, options?: ResolveOptions) => {
			page = (await options!.transformPageChunk!({ html, done: true })) ?? "";
			return new Response(page);
		},
	});
	return page;
}

describe("availableLocales", () => {
	it("offers core's English and German, fully covered", () => {
		expect(availableLocales()).toEqual([
			{ locale: "de", coverage: 1 },
			{ locale: "en", coverage: 1 },
		]);
		expect(activeSources()).toEqual({ sources: [0], epoch: 0 });
	});

	it("computes coverage from build metadata", () => {
		const meta = {
			locales: ["en", "fr"],
			keys: ["a", "b"],
			owners: [0, 0],
			defined: {
				0: {
					en: encodeBitset(new Set([0, 1]), 2),
					fr: encodeBitset(new Set([0]), 2),
				},
			},
		};
		expect(availableLocales(meta, [0])).toEqual([
			{ locale: "en", coverage: 1 },
			{ locale: "fr", coverage: 0.5 },
		]);
	});
});

describe("handleLocale", () => {
	it("serves Accept-Language when there is no cookie, with lang and dir", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		const e = event({ acceptLanguage: "de-AT, en;q=0.5" });
		expect(await handle(e)).toBe('<html lang="de" dir="ltr">');
		expect(e.locals.i18n).toEqual({ locale: "de", sources: [0], epoch: 0 });
		expect(e.locals.timeZone).toBe("Europe/Berlin");
	});

	it("prefers the cookie over Accept-Language, and falls back to en", async () => {
		expect(
			await handle(event({ cookie: "en", acceptLanguage: "de" })),
		).toContain('lang="en"');
		expect(
			await handle(event({ cookie: "ja", acceptLanguage: "ko" })),
		).toContain('lang="en"');
	});

	it("serves a signed-in user's language regardless of cookie and Accept-Language", async () => {
		const e = event({
			cookie: "en",
			acceptLanguage: "en",
			user: { id: "u1", locale: "de" },
		});
		expect(await handle(e)).toContain('lang="de"');
	});

	it("marks right-to-left locales", async () => {
		const e = event({ user: { id: "u1", locale: "ar" } });
		expect(await handle(e)).toBe('<html lang="ar" dir="rtl">');
	});
});

describe("provideRequestContext", () => {
	const hello = msg("hello", [
		[0, "en", "Hello"],
		[0, "de", "Hallo"],
	]);

	it("resolves messages in the current request's locale", () => {
		provideRequestContext();
		getRequestEvent.mockReturnValue({
			locals: {
				i18n: { locale: "de", sources: [0], epoch: 0 },
				timeZone: "UTC",
			},
		});
		expect(hello()).toBe("Hallo");
	});

	it("has no locale outside a request or before the strategy ran", () => {
		provideRequestContext();
		getRequestEvent.mockImplementation(() => {
			throw new Error("no request");
		});
		expect(() => hello()).toThrow(/needs a locale/);
		getRequestEvent.mockReturnValue({ locals: {} });
		expect(() => hello()).toThrow(/needs a locale/);
	});
});

describe("chooseLocale", () => {
	const request = (url = "https://tingbok.example/") => ({
		url: new URL(url),
		cookies: { set: vi.fn() } as unknown as Cookies & {
			set: ReturnType<typeof vi.fn>;
		},
		locals: {
			i18n: { locale: "en", sources: [0], epoch: 0 },
			timeZone: "UTC",
		} as App.Locals,
	});

	it("stores an available locale in the cookie and serves the request in it", () => {
		const event = request();
		expect(chooseLocale("de", event)).toBe(true);
		expect(event.cookies.set).toHaveBeenCalledWith(LOCALE_COOKIE, "de", {
			path: "/",
			maxAge: 31536000,
			sameSite: "lax",
			httpOnly: true,
			secure: true,
		});
		expect(event.locals.i18n).toEqual({ locale: "de", sources: [0], epoch: 0 });
	});

	it("does not mark the cookie secure on a plain HTTP site", () => {
		const event = request("http://127.0.0.1:4173/");
		chooseLocale("de", event);
		expect(event.cookies.set.mock.calls[0]![2]).toMatchObject({
			secure: false,
		});
	});

	it("refuses a locale that is not available", () => {
		const event = request();
		expect(chooseLocale("ja", event)).toBe(false);
		expect(event.cookies.set).not.toHaveBeenCalled();
		expect(event.locals.i18n.locale).toBe("en");
	});
});

describe("languageOptions", () => {
	it("labels languages by own name, current-language name and coverage", () => {
		provideRequestContext();
		getRequestEvent.mockReturnValue({
			locals: {
				i18n: { locale: "en", sources: [0], epoch: 0 },
				timeZone: "UTC",
			},
		});
		expect(languageOptions("en")).toEqual([
			{ locale: "de", label: "Deutsch (German) 100%" },
			{ locale: "en", label: "English 100%" },
		]);
	});

	it("sorts by coverage, then by code", () => {
		provideRequestContext();
		getRequestEvent.mockReturnValue({
			locals: {
				i18n: { locale: "de", sources: [0], epoch: 0 },
				timeZone: "UTC",
			},
		});
		const options = languageOptions("de", [
			{ locale: "de", coverage: 1 },
			{ locale: "en", coverage: 1 },
			{ locale: "ja", coverage: 0.19 },
			{ locale: "fr", coverage: 0.5 },
		]);
		expect(options.map((o) => o.label)).toEqual([
			"Deutsch 100\u00a0%",
			"English (Englisch) 100\u00a0%",
			"français (Französisch) 50\u00a0%",
			"日本語 (Japanisch) 19\u00a0%",
		]);
	});
});

describe("the locale of the written page", () => {
	it("follows a language chosen during the request", async () => {
		const e = event({ cookie: "en" });
		let page = "";
		await handleLocale({
			event: e,
			resolve: async (_event: unknown, options?: ResolveOptions) => {
				chooseLocale("de", {
					cookies: { set: () => {} } as unknown as Cookies,
					locals: e.locals,
					url: new URL("http://localhost/"),
				});
				page =
					(await options!.transformPageChunk!({
						html: "%lang%",
						done: true,
					})) ?? "";
				return new Response(page);
			},
		});
		expect(page).toBe("de");
	});
});
