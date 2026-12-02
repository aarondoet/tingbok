/**
 * Internationalisation on the server: the locale strategy (`handleLocale`), where messages find
 * the request's locale, and the locales offered in the language picker.
 *
 * Only core's messages exist so far: the active sources are core alone and never change (epoch
 * 0). The plugin runtime replaces both with the cached plugin-enablement state.
 */
import type { RequestEvent } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";
import { getRequestEvent } from "$app/server";
import { m } from "#lib/i18n/generated/messages.js";
import { meta } from "#lib/i18n/generated/meta.js";
import {
	compareCodePoints,
	coverage,
	type I18nMeta,
	type LocaleCoverage,
	negotiateLocale,
} from "#lib/i18n/locales.ts";
import {
	type I18nContext,
	isRtl,
	setContextProvider,
} from "#lib/i18n/runtime.ts";
import { getTimezone } from "#lib/time/timezone.ts";

/** The cookie that keeps an anonymous visitor's language. */
export const LOCALE_COOKIE = "locale";
const ONE_YEAR = 60 * 60 * 24 * 365;

/** The active message sources, highest priority first, and their epoch. */
export function activeSources(): Pick<I18nContext, "sources" | "epoch"> {
	return { sources: [0], epoch: 0 };
}

/** The available locales with their coverage, for the active sources. */
export function availableLocales(
	buildMeta: I18nMeta = meta,
	sources = activeSources().sources,
): LocaleCoverage[] {
	return coverage(buildMeta, sources);
}

/**
 * Sets the request's locale and time zone: the signed-in user's language, otherwise the cookie,
 * then `Accept-Language` (matched against the available locales), otherwise `en`. Serves the
 * page with `lang` and `dir` set accordingly.
 */
export const handleLocale: Handle = async ({ event, resolve }) => {
	const available = availableLocales().map(({ locale }) => locale);
	const locale = negotiateLocale({
		userLocale: event.locals.user?.locale,
		cookie: event.cookies.get(LOCALE_COOKIE),
		acceptLanguage: event.request.headers.get("accept-language"),
		available,
	});
	const user = event.locals.user;
	event.locals.i18n = { locale, ...activeSources() };
	event.locals.timeZone = await getTimezone(
		user ? { user: { id: user.id } } : {},
	);
	return resolve(event, {
		// Read when the page is written: choosing a language changes the locale of this request.
		transformPageChunk: ({ html }) =>
			html
				.replace("%lang%", event.locals.i18n.locale)
				.replace("%dir%", isRtl(event.locals.i18n.locale) ? "rtl" : "ltr"),
	});
};

/** Lets messages find the current request's locale, sources and zone. */
export function provideRequestContext(): void {
	setContextProvider(() => {
		let locals: App.Locals;
		try {
			locals = getRequestEvent().locals;
		} catch {
			return undefined;
		}
		return locals.i18n && { ...locals.i18n, timeZone: locals.timeZone };
	});
}

/**
 * Stores the chosen language in the cookie (and, once accounts exist, in the signed-in user's
 * setting) and serves the rest of this request in it. Returns false for a locale that is not
 * available.
 */
export function chooseLocale(
	locale: string,
	{ cookies, locals, url }: Pick<RequestEvent, "cookies" | "locals" | "url">,
): boolean {
	if (!availableLocales().some((l) => l.locale === locale)) return false;
	cookies.set(LOCALE_COOKIE, locale, {
		path: "/",
		maxAge: ONE_YEAR,
		sameSite: "lax",
		httpOnly: true,
		// Secure whenever the site is served over HTTPS (its URL comes from PUBLIC_URL). The
		// language is not sensitive, and browsers that refuse secure cookies over plain HTTP
		// would otherwise forget it on a local http://127.0.0.1 setup.
		secure: url.protocol === "https:",
	});
	locals.i18n = { ...locals.i18n, locale };
	return true;
}

export type LanguageOption = { locale: string; label: string };

/**
 * The language picker's options: each available locale labelled with its own name, its name in
 * the current language when that differs, and its coverage; by coverage, then by code.
 */
export function languageOptions(
	current: string,
	available: LocaleCoverage[] = availableLocales(),
): LanguageOption[] {
	const inCurrent = new Intl.DisplayNames([current], { type: "language" });
	return available
		.toSorted(
			(a, b) =>
				b.coverage - a.coverage || compareCodePoints(a.locale, b.locale),
		)
		.map(({ locale, coverage }) => {
			const name = new Intl.DisplayNames([locale], { type: "language" }).of(
				locale,
			)!;
			const uiName = inCurrent.of(locale)!;
			return {
				locale,
				label:
					name === uiName
						? m.language_option_same_name({ name, coverage })
						: m.language_option({ name, uiName, coverage }),
			};
		});
}
