/**
 * Locale logic shared by the compiler, the runtime and the server: canonical tags, the fallback
 * chain, negotiation (RFC 4647 lookup) and coverage.
 */

/** The default locale, used when nothing else matches. */
export const DEFAULT_LOCALE = "en";

/** The canonical BCP 47 spelling of a tag, or `undefined` for an invalid one. */
export function canonicalLocale(tag: string): string | undefined {
	try {
		return Intl.getCanonicalLocales(tag)[0];
	} catch {
		return undefined;
	}
}

/** Orders strings by code point (unlike `localeCompare`, independent of the runtime's locale). */
export function compareCodePoints(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** The parents of a locale by truncation: `zh-Hant-TW` → `zh-Hant`, `zh` (RFC 4647 lookup). */
export function parents(locale: string): string[] {
	const subtags = locale.split("-");
	const result: string[] = [];
	for (let n = subtags.length - 1; n > 0; n--) {
		// A single-character subtag (an extension or private-use singleton) never ends a tag.
		if (subtags[n - 1]!.length === 1) continue;
		result.push(subtags.slice(0, n).join("-"));
	}
	return result;
}

/**
 * The order in which locales are tried for a requested locale: the locale, its parents, `en`,
 * `de`, then every other build locale by code point.
 */
export function chain(
	locale: string,
	buildLocales: Iterable<string>,
): string[] {
	const rest = [...buildLocales].sort(compareCodePoints);
	return [...new Set([locale, ...parents(locale), "en", "de", ...rest])];
}

/** RFC 4647 lookup: the requested tag or its closest parent among the available locales. */
export function lookup(
	requested: string,
	available: readonly string[],
): string | undefined {
	const byLowerCase = new Map(available.map((l) => [l.toLowerCase(), l]));
	const tag = requested.toLowerCase();
	for (const candidate of [tag, ...parents(tag)]) {
		const match = byLowerCase.get(candidate);
		if (match) return match;
	}
	return undefined;
}

/** The language ranges of an `Accept-Language` header, best first, without `q=0` entries. */
export function parseAcceptLanguage(
	header: string | null | undefined,
): string[] {
	if (!header) return [];
	return header
		.split(",")
		.map((entry, index) => {
			const [range = "", ...params] = entry.trim().split(";");
			const q = params.find((p) => p.trim().startsWith("q="));
			const quality = q === undefined ? 1 : Number(q.trim().slice(2));
			return { range: range.trim(), quality, index };
		})
		.filter(({ range, quality }) => range !== "" && quality > 0)
		.sort((a, b) => b.quality - a.quality || a.index - b.index)
		.map(({ range }) => range);
}

export type NegotiationInput = {
	/** The signed-in user's saved locale; used as is, even when it is no longer available. */
	userLocale?: string | null;
	/** The `locale` cookie. */
	cookie?: string | null;
	/** The `Accept-Language` header. */
	acceptLanguage?: string | null;
	/** The available locales. */
	available: readonly string[];
};

/**
 * The locale a request is served in: the signed-in user's setting; otherwise the cookie, then
 * `Accept-Language`, each matched against the available locales; otherwise `en`.
 */
export function negotiateLocale({
	userLocale,
	cookie,
	acceptLanguage,
	available,
}: NegotiationInput): string {
	if (userLocale) return userLocale;
	for (const requested of [cookie, ...parseAcceptLanguage(acceptLanguage)]) {
		if (!requested) continue;
		const canonical = canonicalLocale(requested);
		const match = canonical && lookup(canonical, available);
		if (match) return match;
	}
	return DEFAULT_LOCALE;
}

/** Encodes a set of key indexes as a hex bitset (four keys per character). */
export function encodeBitset(set: ReadonlySet<number>, size: number): string {
	let hex = "";
	for (let i = 0; i < size; i += 4) {
		let nibble = 0;
		for (let bit = 0; bit < 4; bit++) if (set.has(i + bit)) nibble |= 1 << bit;
		hex += nibble.toString(16);
	}
	return hex;
}

export function decodeBitset(hex: string): Set<number> {
	const set = new Set<number>();
	for (let c = 0; c < hex.length; c++) {
		const nibble = Number.parseInt(hex[c]!, 16);
		for (let bit = 0; bit < 4; bit++)
			if (nibble & (1 << bit)) set.add(c * 4 + bit);
	}
	return set;
}

/** Build metadata about which source defines which keys in which locale (server-only). */
export type I18nMeta = {
	/** Every build locale, sorted by code point. */
	locales: readonly string[];
	keys: readonly string[];
	/** The owning source of each key, by key index. */
	owners: readonly number[];
	/** Per source and locale, the keys defined there (an `encodeBitset` value). */
	defined: Readonly<Record<number, Readonly<Record<string, string>>>>;
};

export type LocaleCoverage = { locale: string; coverage: number };

/**
 * The available locales and their coverage, for the active sources: a locale is available when an
 * active source defines a key owned by an active source in it; its coverage is the share of those
 * owned keys that resolve to the locale or one of its parents. In the order of `meta.locales`.
 */
export function coverage(
	meta: I18nMeta,
	activeSources: readonly number[],
): LocaleCoverage[] {
	const active = new Set(activeSources);
	const owned = meta.keys.flatMap((_, i) =>
		active.has(meta.owners[i]!) ? [i] : [],
	);
	const definedIn = new Map<string, Set<number>>();
	for (const source of activeSources) {
		for (const [locale, bits] of Object.entries(meta.defined[source] ?? {})) {
			const set = definedIn.get(locale) ?? new Set<number>();
			for (const key of decodeBitset(bits)) set.add(key);
			definedIn.set(locale, set);
		}
	}
	const result: LocaleCoverage[] = [];
	for (const locale of meta.locales) {
		const own = definedIn.get(locale);
		if (!own || !owned.some((key) => own.has(key))) continue;
		const sets = [locale, ...parents(locale)].flatMap((l) => {
			const set = definedIn.get(l);
			return set ? [set] : [];
		});
		const covered = owned.filter((key) => sets.some((set) => set.has(key)));
		result.push({ locale, coverage: covered.length / owned.length });
	}
	return result;
}
