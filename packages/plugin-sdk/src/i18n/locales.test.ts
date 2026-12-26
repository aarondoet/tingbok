import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
	canonicalLocale,
	chain,
	compareCodePoints,
	coverage,
	decodeBitset,
	encodeBitset,
	lookup,
	negotiateLocale,
	parents,
	parseAcceptLanguage,
} from "./locales.ts";

describe("canonicalLocale", () => {
	it("canonicalises valid tags and rejects invalid ones", () => {
		expect(canonicalLocale("en-us")).toBe("en-US");
		expect(canonicalLocale("zh-hant-tw")).toBe("zh-Hant-TW");
		expect(canonicalLocale("not a locale")).toBeUndefined();
		expect(canonicalLocale("")).toBeUndefined();
	});
});

describe("compareCodePoints", () => {
	it("orders by code point", () => {
		expect(["b", "a", "B", "ä", "a"].sort(compareCodePoints)).toEqual([
			"B",
			"a",
			"a",
			"b",
			"ä",
		]);
	});
});

describe("parents", () => {
	it("truncates subtags (RFC 4647 lookup)", () => {
		expect(parents("zh-Hant-TW")).toEqual(["zh-Hant", "zh"]);
		expect(parents("de-AT")).toEqual(["de"]);
		expect(parents("en")).toEqual([]);
	});

	it("drops a singleton left at the end", () => {
		expect(parents("de-DE-u-co-phonebk")).toEqual([
			"de-DE-u-co",
			"de-DE",
			"de",
		]);
		expect(parents("en-x-private")).toEqual(["en"]);
	});
});

describe("chain", () => {
	it("is the locale, its parents, en, de, then the rest by code point", () => {
		expect(chain("de-AT", ["ja", "fr", "de", "en"])).toEqual([
			"de-AT",
			"de",
			"en",
			"fr",
			"ja",
		]);
		expect(chain("zh-Hant-TW", ["zh", "en"])).toEqual([
			"zh-Hant-TW",
			"zh-Hant",
			"zh",
			"en",
			"de",
		]);
	});

	const locale = fc.constantFrom(
		"en",
		"de",
		"de-AT",
		"fr",
		"fr-CA",
		"ja",
		"zh-Hant-TW",
		"pt-BR",
		"ar",
	);

	it("is deterministic, deduplicated, starts with the locale and contains every build locale", async () => {
		await fc.assert(
			fc.property(locale, fc.array(locale), (l, build) => {
				const result = chain(l, build);
				expect(chain(l, [...build].reverse())).toEqual(result);
				expect(new Set(result).size).toBe(result.length);
				expect(result[0]).toBe(l);
				for (const b of build) expect(result).toContain(b);
				if (![l, ...parents(l)].includes("de"))
					expect(result.indexOf("en")).toBeLessThan(result.indexOf("de"));
			}),
		);
	});
});

describe("lookup", () => {
	const available = ["en", "de", "zh-Hant", "fr-CA"];

	it("matches exactly, case-insensitively and through parents", () => {
		expect(lookup("de", available)).toBe("de");
		expect(lookup("DE-at", available)).toBe("de");
		expect(lookup("zh-Hant-TW", available)).toBe("zh-Hant");
		expect(lookup("fr-ca", available)).toBe("fr-CA");
	});

	it("does not match a more specific available locale", () => {
		expect(lookup("fr", available)).toBeUndefined();
		expect(lookup("ja", available)).toBeUndefined();
		expect(lookup("*", available)).toBeUndefined();
	});
});

describe("parseAcceptLanguage", () => {
	it("orders by quality and drops q=0 and junk", () => {
		expect(
			parseAcceptLanguage("fr;q=0.5, de-AT, en;q=0.8, ja;q=0, x;q=abc, ;q=1"),
		).toEqual(["de-AT", "en", "fr"]);
		expect(parseAcceptLanguage(null)).toEqual([]);
	});

	it("keeps the header order for equal quality", () => {
		expect(parseAcceptLanguage("ja, ko;q=1, zh")).toEqual(["ja", "ko", "zh"]);
	});
});

describe("negotiateLocale", () => {
	const available = ["en", "de", "fr"];

	it("prefers the signed-in user's locale and ignores cookie and header", () => {
		expect(
			negotiateLocale({
				userLocale: "de",
				cookie: "fr",
				acceptLanguage: "fr",
				available,
			}),
		).toBe("de");
	});

	it("keeps a user locale that is no longer available", () => {
		expect(negotiateLocale({ userLocale: "ja", available })).toBe("ja");
	});

	it("uses the cookie, then Accept-Language, then en", () => {
		expect(
			negotiateLocale({ cookie: "de-CH", acceptLanguage: "fr", available }),
		).toBe("de");
		expect(
			negotiateLocale({ cookie: "ja", acceptLanguage: "ja, fr-BE", available }),
		).toBe("fr");
		expect(
			negotiateLocale({ cookie: "%%", acceptLanguage: "ja", available }),
		).toBe("en");
		expect(negotiateLocale({ available })).toBe("en");
	});
});

describe("bitsets", () => {
	it("round-trip", async () => {
		await fc.assert(
			fc.property(fc.array(fc.boolean(), { maxLength: 70 }), (bits) => {
				const set = new Set(bits.flatMap((b, i) => (b ? [i] : [])));
				const decoded = decodeBitset(encodeBitset(set, bits.length));
				expect([...set].every((i) => decoded.has(i))).toBe(true);
				expect(decoded.size).toBe(set.size);
			}),
		);
	});
});

describe("coverage", () => {
	// Keys 0..3 owned by core (source 0); key 4 owned by plugin 7.
	const meta = {
		locales: ["de", "de-AT", "en", "fr", "ja"],
		keys: ["a", "b", "c", "d", "e"],
		owners: [0, 0, 0, 0, 7],
		defined: {
			0: {
				en: encodeBitset(new Set([0, 1, 2, 3]), 5),
				de: encodeBitset(new Set([0, 1, 2, 3]), 5),
			},
			7: {
				ja: encodeBitset(new Set([4]), 5),
				fr: encodeBitset(new Set([0]), 5),
				"de-AT": encodeBitset(new Set([1]), 5),
			},
		},
	};

	it("lists available locales with their share of resolvable owned keys", () => {
		expect(coverage(meta, [7, 0])).toEqual([
			{ locale: "de", coverage: 0.8 },
			{ locale: "de-AT", coverage: 0.8 },
			{ locale: "en", coverage: 0.8 },
			{ locale: "fr", coverage: 0.2 },
			{ locale: "ja", coverage: 0.2 },
		]);
	});

	it("ignores disabled sources and their translations", () => {
		expect(coverage(meta, [0])).toEqual([
			{ locale: "de", coverage: 1 },
			{ locale: "en", coverage: 1 },
		]);
	});

	it("skips sources without definitions and parents without a catalogue", () => {
		const regional = {
			...meta,
			locales: ["en", "pt-BR"],
			defined: {
				0: { ...meta.defined[0], "pt-BR": encodeBitset(new Set([0]), 5) },
			},
		};
		expect(coverage(regional, [9, 0])).toEqual([
			{ locale: "en", coverage: 1 },
			{ locale: "pt-BR", coverage: 0.25 },
		]);
	});

	it("handles a build without keys", () => {
		expect(
			coverage({ locales: [], keys: [], owners: [], defined: {} }, [0]),
		).toEqual([]);
	});
});
