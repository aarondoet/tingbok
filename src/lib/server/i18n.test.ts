import type { Cookies, RequestEvent } from "@sveltejs/kit";
import type { ResolveOptions } from "@sveltejs/kit/hooks";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIDECAR_MANIFEST } from "#lib/i18n/compiler/stage2.ts";
import { encodeBitset } from "#lib/i18n/locales.ts";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";
import {
	activeSources,
	addSidecarPreloads,
	anonymousLocale,
	findSidecarManifest,
	availableLocales,
	chooseLocale,
	handleLocale,
	LOCALE_COOKIE,
	languageOptions,
	provideRequestContext,
	resetActiveSources,
	setActiveSources,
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
		// The bundled plugins are enabled: search (source 9), motions (source 8), todos (source 7), meetings (source 6), calendar (source 5), mail (source 4), printer (source 3), attendance (source 2) and people (source 1) come before core (source 0).
		expect(activeSources()).toEqual({
			sources: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
			epoch: 0,
		});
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
		expect(e.locals.i18n).toEqual({
			locale: "de",
			sources: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
			epoch: 0,
		});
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
			user: {
				id: "u1",
				name: "Ida",
				email: "ida@example.org",
				locale: "de",
				groups: new Set(),
			},
		});
		expect(await handle(e)).toContain('lang="de"');
	});

	it("marks right-to-left locales", async () => {
		const e = event({
			user: {
				id: "u1",
				name: "Ida",
				email: "ida@example.org",
				locale: "ar",
				groups: new Set(),
			},
		});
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

	it("finds the texts of the enabled plugins outside a request, as in the mails a job writes", () => {
		const invitation = msg("plugin_test_invitation", [
			[7, "en", "Invitation"],
			[7, "de", "Einladung"],
		]);
		provideRequestContext();
		getRequestEvent.mockImplementation(() => {
			throw new Error("no request");
		});
		setActiveSources([7, 0], 1);
		expect(invitation({}, { locale: "de" })).toBe("Einladung");
		// Not those of a plugin that is off.
		setActiveSources([0], 2);
		expect(invitation({}, { locale: "de" })).toBe("plugin_test_invitation");
		resetActiveSources();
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

describe("anonymousLocale", () => {
	const available = ["de", "en"];
	const headers = (init: Record<string, string>) => new Headers(init);

	it("takes the language cookie first", () => {
		expect(
			anonymousLocale(
				headers({
					cookie: `theme=dark; ${LOCALE_COOKIE}=de; other=x`,
					"accept-language": "en",
				}),
				available,
			),
		).toBe("de");
	});

	it("falls back to Accept-Language, then to en", () => {
		expect(
			anonymousLocale(
				headers({ "accept-language": "de-AT, en;q=0.5" }),
				available,
			),
		).toBe("de");
		expect(
			anonymousLocale(headers({ cookie: "theme=dark; x" }), available),
		).toBe("en");
		expect(anonymousLocale(headers({}), available)).toBe("en");
	});

	it("ignores a cookie that cannot be decoded or is not available", () => {
		expect(
			anonymousLocale(
				headers({ cookie: `${LOCALE_COOKIE}=%E0`, "accept-language": "de" }),
				available,
			),
		).toBe("de");
		expect(
			anonymousLocale(headers({ cookie: `${LOCALE_COOKIE}=ja` }), available),
		).toBe("en");
	});

	it("offers the available locales by default", () => {
		expect(anonymousLocale(headers({ "accept-language": "de" }))).toBe("de");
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

	it("keeps and marks a stored locale that is no longer available", () => {
		provideRequestContext();
		getRequestEvent.mockReturnValue({
			locals: {
				i18n: { locale: "en", sources: [0], epoch: 0 },
				timeZone: "UTC",
			},
		});
		expect(languageOptions("ja")).toEqual([
			{ locale: "de", label: "Deutsch (ドイツ語) 100%" },
			{ locale: "en", label: "English (英語) 100%" },
			{
				locale: "ja",
				label: "ja (no longer available)",
				disabled: true,
			},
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

describe("per-locale message files on the server", () => {
	it("orders the compiled sources by priority, core last", () => {
		const meta = {
			locales: [],
			keys: [],
			owners: [],
			defined: { 0: {}, 1: {}, 4: {} },
		};
		expect(activeSources(meta)).toEqual({ sources: [4, 1, 0], epoch: 0 });
		setActiveSources([2, 0], 7);
		expect(activeSources(meta)).toEqual({ sources: [2, 0], epoch: 7 });
		resetActiveSources();
		expect(activeSources(meta)).toEqual({ sources: [4, 1, 0], epoch: 0 });
	});

	it("finds the manifest in a directory above the server code, or returns none", () => {
		const root = mkdtempSync(join(tmpdir(), "sidecars-"));
		mkdirSync(join(root, "server/chunks"), { recursive: true });
		const from = pathToFileURL(join(root, "server/chunks/hooks.js")).href;
		expect(findSidecarManifest(from)).toEqual({});
		writeFileSync(
			join(root, "server", SIDECAR_MANIFEST),
			'{"a.js":{"files":{},"keys":{}}}',
		);
		expect(findSidecarManifest(from)).toEqual({
			"a.js": { files: {}, keys: {} },
		});
		expect(findSidecarManifest()).toEqual({});
	});

	it("preloads the message files of preloaded chunks in the locales the page needs", () => {
		const manifest = {
			"_app/immutable/nodes/0.js": {
				files: {
					de: "_app/immutable/i18n/a.de.js",
					en: "_app/immutable/i18n/a.en.js",
					fr: "_app/immutable/i18n/a.fr.js",
				},
				keys: {
					title: [
						[0, "en"],
						[0, "de"],
						[1, "fr"],
					] as [number, string][],
					hint: [
						[0, "en"],
						[0, "de"],
					] as [number, string][],
				},
			},
		};
		const html =
			'<link href="../_app/immutable/nodes/0.js" rel="modulepreload">' +
			'<link rel="modulepreload" href="./_app/immutable/entry/app.js">' +
			'<link rel="modulepreload" href="https://cdn.example/x.js">' +
			'<link rel="modulepreload">';
		expect(
			addSidecarPreloads(html, manifest, { locale: "fr", sources: [1, 0] }),
		).toBe(
			'<link href="../_app/immutable/nodes/0.js" rel="modulepreload">' +
				'<link rel="modulepreload" href="../_app/immutable/i18n/a.en.js">' +
				'<link rel="modulepreload" href="../_app/immutable/i18n/a.fr.js">' +
				'<link rel="modulepreload" href="./_app/immutable/entry/app.js">' +
				'<link rel="modulepreload" href="https://cdn.example/x.js">' +
				'<link rel="modulepreload">',
		);
	});

	it("writes the active sources into the page", async () => {
		const e = event({});
		expect(await handle(e, '<html data-i18n-sources="%i18n.sources%">')).toBe(
			'<html data-i18n-sources="10,9,8,7,6,5,4,3,2,1,0">',
		);
	});
});
