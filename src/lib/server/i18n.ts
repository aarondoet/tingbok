/**
 * Internationalisation on the server: the locale strategy (`handleLocale`), where messages find
 * the request's locale, and the locales offered in the language picker.
 *
 * The active sources are the plugin runtime's activation (`setActiveSources`): the enabled plugins by
 * priority, then core. Before the runtime sets them, every compiled source is active.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RequestEvent } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";
import { getRequestEvent } from "$app/server";
import { m } from "#lib/i18n/generated/messages.js";
import {
	SIDECAR_MANIFEST,
	type SidecarManifest,
} from "#lib/i18n/compiler/stage2.ts";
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
	neededLocales,
	setContextProvider,
} from "#lib/i18n/runtime.ts";
import { getTimezone } from "#lib/time/timezone.ts";

/** The cookie that keeps an anonymous visitor's language. */
export const LOCALE_COOKIE = "locale";
const ONE_YEAR = 60 * 60 * 24 * 365;

let plugins: { sources: readonly number[]; epoch: number } | undefined;

/**
 * Sets the active message sources and their activation epoch: the plugin runtime calls it on every
 * activation, so the language picker, the coverage and every request follow the enabled plugins.
 */
export function setActiveSources(
	sources: readonly number[],
	epoch: number,
): void {
	plugins = { sources: [...sources], epoch };
}

/** Forgets the activation: every compiled source is active again (tests). */
export function resetActiveSources(): void {
	plugins = undefined;
}

/**
 * The active message sources, highest priority first (core last), and their epoch. Before the plugin
 * runtime has set them, every compiled source is active, at epoch 0.
 */
export function activeSources(
	buildMeta: I18nMeta = meta,
): Pick<I18nContext, "sources" | "epoch"> {
	if (plugins) return { sources: [...plugins.sources], epoch: plugins.epoch };
	const sources = Object.keys(buildMeta.defined)
		.map(Number)
		.sort((a, b) => b - a);
	return { sources, epoch: 0 };
}

/**
 * Finds the client build's map of chunks to message files, which the build writes into the server
 * output; looks in the directories above `from`. Empty in development and tests.
 */
export function findSidecarManifest(
	from: string = import.meta.url,
): SidecarManifest {
	let dir = dirname(fileURLToPath(from));
	for (let level = 0; level < 4; level++) {
		const path = join(dir, SIDECAR_MANIFEST);
		if (existsSync(path))
			return JSON.parse(readFileSync(path, "utf8")) as SidecarManifest;
		dir = dirname(dir);
	}
	return {};
}

/**
 * Adds `modulepreload` links for the message files of every preloaded chunk, in the locales the
 * page needs, so they load in parallel with the chunks instead of after them.
 */
export function addSidecarPreloads(
	html: string,
	manifest: SidecarManifest,
	{ locale, sources }: Pick<I18nContext, "locale" | "sources">,
): string {
	return html.replace(/<link\b[^>]*\brel="modulepreload"[^>]*>/g, (tag) => {
		const href = /\bhref="([^"]+)"/.exec(tag)?.[1] ?? "";
		const at = href.indexOf("_app/");
		const entry = at < 0 ? undefined : manifest[href.slice(at)];
		if (!entry) return tag;
		const prefix = href.slice(0, at);
		return (
			tag +
			neededLocales(Object.values(entry.keys), locale, sources)
				.map(
					(l) => `<link rel="modulepreload" href="${prefix}${entry.files[l]}">`,
				)
				.join("")
		);
	});
}

let sidecarManifest: SidecarManifest | undefined;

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
		transformPageChunk: ({ html }) => {
			const { i18n } = event.locals;
			sidecarManifest ??= findSidecarManifest();
			return addSidecarPreloads(
				html
					.replace("%lang%", i18n.locale)
					.replace("%dir%", isRtl(i18n.locale) ? "rtl" : "ltr")
					.replace("%i18n.sources%", i18n.sources.join(",")),
				sidecarManifest,
				i18n,
			);
		},
	});
};

/**
 * Lets messages find the current request's locale, sources and zone. Outside a request, as in a job that writes a
 * mail, the caller names the locale, and the texts of the enabled plugins are found all the same.
 */
export function provideRequestContext(): void {
	setContextProvider(() => {
		let locals: App.Locals;
		try {
			locals = getRequestEvent().locals;
		} catch {
			return activeSources();
		}
		return locals.i18n
			? { ...locals.i18n, timeZone: locals.timeZone }
			: activeSources();
	});
}

/**
 * Stores the chosen language in the cookie and serves the rest of this request in it. The remote
 * form also persists it for a signed-in user. Returns false for a locale that is not available.
 */
export function chooseLocale(
	locale: string,
	{ cookies, locals, url }: Pick<RequestEvent, "cookies" | "locals" | "url">,
): boolean {
	if (!availableLocales().some((l) => l.locale === locale)) return false;
	cookies.set(
		LOCALE_COOKIE,
		locale,
		localeCookieOptions(url.protocol === "https:"),
	);
	locals.i18n = { ...locals.i18n, locale };
	if (locals.user) locals.user.locale = locale;
	return true;
}

/**
 * The language cookie's options. `secure` whenever the site is served over HTTPS (its URL comes
 * from PUBLIC_URL): the language is not sensitive, and browsers that refuse secure cookies over
 * plain HTTP would otherwise forget it on a local http://127.0.0.1 setup.
 */
export function localeCookieOptions(secure: boolean) {
	return {
		path: "/",
		maxAge: ONE_YEAR,
		sameSite: "lax" as const,
		httpOnly: true,
		secure,
	};
}

/**
 * The language a request is served in when nobody is signed in: the language cookie, then
 * `Accept-Language`, then `en`. Sign-in uses it to set a new user's language to the one the
 * sign-in was made in.
 */
export function anonymousLocale(
	headers: Headers,
	available: string[] = availableLocales().map(({ locale }) => locale),
): string {
	return negotiateLocale({
		cookie: readCookie(headers.get("cookie"), LOCALE_COOKIE),
		acceptLanguage: headers.get("accept-language"),
		available,
	});
}

/** One cookie's value from a `Cookie` header. */
function readCookie(header: string | null, name: string): string | undefined {
	for (const pair of header?.split(";") ?? []) {
		const at = pair.indexOf("=");
		if (at >= 0 && pair.slice(0, at).trim() === name) {
			try {
				return decodeURIComponent(pair.slice(at + 1).trim());
			} catch {
				return undefined;
			}
		}
	}
	return undefined;
}

export type LanguageOption = {
	locale: string;
	label: string;
	disabled?: boolean;
};

/**
 * The language picker's options: each available locale labelled with its own name, its name in
 * the current language when that differs, and its coverage; by coverage, then by code.
 */
export function languageOptions(
	current: string,
	available: LocaleCoverage[] = availableLocales(),
): LanguageOption[] {
	const inCurrent = new Intl.DisplayNames([current], { type: "language" });
	const options = available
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
	if (available.some(({ locale }) => locale === current)) return options;
	return [
		...options,
		{
			locale: current,
			label: m.language_option_unavailable({ locale: current }),
			disabled: true,
		},
	];
}
