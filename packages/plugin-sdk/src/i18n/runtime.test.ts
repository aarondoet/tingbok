import { afterEach, describe, expect, it } from "vitest";
import { Temporal } from "../time/index.ts";
import {
	type Ctx,
	type Definition,
	isRtl,
	loadMessages,
	messageByKey,
	msg,
	neededLocales,
	registerMessages,
	resolveDefinition,
	setContextProvider,
	textDirection,
	textInSources,
	toText,
} from "./runtime.ts";

afterEach(() => setContextProvider(() => undefined));

const items = msg<{ count: number }>("items", [
	[
		0,
		"en",
		(c: Ctx) => {
			const d0 = c.e(c.v("count"), "integer", {});
			return [() => ["One item"], () => [c.f(d0), " items"]][
				c.s([d0], [["one"], [null]])
			]!();
		},
	],
	[
		0,
		"de",
		(c: Ctx) => {
			const d0 = c.e(c.v("count"), "integer", {});
			return [() => ["Ein Eintrag"], () => [c.f(d0), " Einträge"]][
				c.s([d0], [["one"], [null]])
			]!();
		},
	],
]);

describe("messageByKey", () => {
	it("finds a created message by its key, and nothing for an unknown key", () => {
		const made = msg("plugin_test_by_key_example", [[0, "en", "Hello"]]);
		expect(messageByKey("plugin_test_by_key_example")).toBe(made);
		expect(messageByKey("plugin_test_by_key_unknown")).toBeUndefined();
	});
});

describe("msg", () => {
	it("needs a locale outside a request", () => {
		expect(() => items({ count: 1 })).toThrow(/needs a locale/);
	});

	it("formats with an explicit locale", () => {
		expect(items({ count: 1 }, { locale: "en" })).toBe("One item");
		expect(items({ count: 3 }, { locale: "de" })).toBe("3 Einträge");
		expect(items.key).toBe("items");
	});

	it("takes the locale, sources and zone from the context provider", () => {
		setContextProvider(() => ({ locale: "de-AT", sources: [0], epoch: 1 }));
		expect(items({ count: 1 })).toBe("Ein Eintrag");
		expect(items({ count: 1 }, { locale: "en" })).toBe("One item");
	});

	it("falls back through the chain and formats in the definition's locale", () => {
		const count = msg<{ n: number }>("count", [
			[0, "en", (c) => [c.f(c.e(c.v("n"), "number"))]],
		]);
		expect(count({ n: 1234.5 }, { locale: "de" })).toBe("1,234.5");
		const onlyJa = msg("only_ja", [[3, "ja", "こんにちは"]]);
		setContextProvider(() => ({ locale: "en", sources: [3, 0], epoch: 0 }));
		expect(onlyJa()).toBe("こんにちは");
	});

	it("prefers the locale over source priority, and priority within a locale", () => {
		const defs: Definition[] = [
			[0, "en", "Home"],
			[0, "de", "Startseite"],
			[7, "fr", "Accueil"],
			[9, "en", "Start"],
			[5, "fr", "Maison"],
		];
		const home = msg("home", defs);
		setContextProvider(() => ({
			locale: "fr",
			sources: [9, 7, 5, 0],
			epoch: 0,
		}));
		expect(home()).toBe("Accueil");
		setContextProvider(() => ({
			locale: "fr",
			sources: [9, 5, 7, 0],
			epoch: 1,
		}));
		expect(home()).toBe("Maison");
		setContextProvider(() => ({ locale: "fr", sources: [9, 0], epoch: 2 }));
		expect(home()).toBe("Start");
		setContextProvider(() => ({ locale: "de-AT", sources: [9, 0], epoch: 3 }));
		expect(home()).toBe("Startseite");
	});

	it("shows the key when no active source defines the message", () => {
		const orphan = msg("plugin_x_y_title", [[4, "en", "Title"]]);
		expect(orphan({}, { locale: "en" })).toBe("plugin_x_y_title");
	});

	it("returns parts with markup, and text without it", () => {
		const cta = msg<
			{ url: string },
			{ link: { options: { href: unknown }; children: true } }
		>("cta", [
			[
				0,
				"en",
				(c) => [
					"Read ",
					{
						type: "markup",
						kind: "open",
						name: "link",
						options: { href: c.o(c.v("url")) },
					},
					"the docs",
					{ type: "markup", kind: "close", name: "link", options: {} },
				],
			],
		]);
		const parts = cta.parts({ url: "/docs" }, { locale: "en" });
		expect(parts[1]).toEqual({
			type: "markup",
			kind: "open",
			name: "link",
			options: { href: "/docs" },
		});
		expect(cta({ url: "/docs" }, { locale: "en" })).toBe("Read the docs");
		expect(toText(parts)).toBe("Read the docs");
	});

	it("merges options of an annotated variable and replaces them for another function", () => {
		const m = msg<{ x: number }>("m", [
			[
				0,
				"en",
				(c) => {
					const d0 = c.e(c.v("x"), "number", { minimumFractionDigits: "1" });
					return [
						c.f(c.e(d0, undefined, { maximumFractionDigits: "1" })),
						" ",
						c.f(c.e(d0, "integer")),
						" ",
						String(c.o(d0)),
					];
				},
			],
		]);
		expect(m({ x: 2.25 }, { locale: "en" })).toBe("2.3 2 2.25");
	});

	it("uses the fallback for a value its function cannot format, and for missing inputs", () => {
		const m = msg<{ at: Temporal.PlainDate; name: string }>("m", [
			[0, "en", (c) => [c.f(c.e(c.v("at"), "time")), c.f(c.e(c.v("missing")))]],
		]);
		expect(
			m(
				{ at: Temporal.PlainDate.from("2026-03-29"), name: "x" },
				{ locale: "en" },
			),
		).toBe("{:time}undefined");
		const bare = msg("bare", [
			[0, "en", (c) => [c.f(c.e({ toString: null }))]],
		]);
		expect(bare({}, { locale: "en" })).toBe("{$}");
	});

	it("shows instants in the call's or the context's zone", () => {
		const at = msg<{ at: Temporal.Instant }>("at", [
			[0, "en", (c) => [c.f(c.e(c.v("at"), "time"))]],
		]);
		const instant = Temporal.Instant.from("2026-03-29T01:30:00Z");
		setContextProvider(() => ({
			locale: "en",
			sources: [0],
			epoch: 0,
			timeZone: "Europe/Berlin",
		}));
		expect(at({ at: instant })).toBe("3:30 AM");
		expect(at({ at: instant }, { timeZone: "UTC" })).toBe("1:30 AM");
	});

	it("isolates placeholders only in right-to-left locales", () => {
		const hello = msg<{ name: string }>("hello", [
			[0, "ar", (c) => ["مرحبا ", c.f(c.e(c.v("name")))]],
			[0, "en", (c) => ["Hello ", c.f(c.e(c.v("name")))]],
		]);
		expect(hello({ name: "Anna" }, { locale: "ar" })).toBe("مرحبا ⁨Anna⁩");
		expect(hello({ name: "Anna" }, { locale: "en" })).toBe("Hello Anna");
		expect(isRtl("he")).toBe(true);
		expect(isRtl("he")).toBe(true);
		expect(textDirection({ textInfo: { direction: "rtl" } })).toBe("rtl");
		expect(textDirection({})).toBeUndefined();
	});
});

describe("textInSources", () => {
	const title = msg("plugin_hidden_title", [
		[7, "en", "Hidden"],
		[7, "de", "Versteckt"],
	]);

	it("resolves a source that is not active, in the locale the request asks for", () => {
		setContextProvider(() => ({ locale: "de", sources: [0], epoch: 1 }));
		expect(title()).toBe("plugin_hidden_title");
		expect(textInSources(title, [7, 0])).toBe("Versteckt");
		expect(textInSources(title, [7, 0], { locale: "en" })).toBe("Hidden");
	});
});

describe("variant selection", () => {
	const pick = (
		selectors: [unknown, string][],
		variants: (string | null)[][],
	) => {
		let result = -1;
		msg("s", [
			[
				0,
				"en",
				(c) => {
					result = c.s(
						selectors.map(([value, fn]) => c.e(value, fn)),
						variants,
					);
					return [];
				},
			],
		])({}, { locale: "en" });
		return result;
	};

	it("prefers exact keys, then categories, then catch-alls, per selector in order", () => {
		const variants = [
			["one", "a"],
			["1", null],
			[null, "a"],
			[null, null],
		];
		expect(
			pick(
				[
					[1, "integer"],
					["a", "string"],
				],
				variants,
			),
		).toBe(1);
		expect(
			pick(
				[
					[2, "integer"],
					["a", "string"],
				],
				variants,
			),
		).toBe(2);
		expect(
			pick(
				[
					[2, "integer"],
					["b", "string"],
				],
				variants,
			),
		).toBe(3);
		expect(
			pick(
				[
					[1, "number"],
					["a", "string"],
				],
				[
					["one", "a"],
					[null, null],
				],
			),
		).toBe(0);
	});

	it("keeps the first variant among equal ones and treats a failing selector as no match", () => {
		expect(pick([["x", "string"]], [[null], [null]])).toBe(0);
		expect(pick([["x", "integer"]], [["one"], [null]])).toBe(1);
	});
});

describe("per-locale loading", () => {
	const refs = {
		title: [
			[0, "en"],
			[0, "de"],
			[1, "fr"],
		],
		hint: [
			[0, "en"],
			[0, "de"],
		],
	} as const;

	it("resolves definitions and computes the locales a chunk needs", () => {
		expect(resolveDefinition(refs.title, "fr-CA", [1, 0])).toEqual([1, "fr"]);
		expect(resolveDefinition(refs.title, "fr", [0])).toEqual([0, "en"]);
		expect(resolveDefinition([], "fr", [0])).toBeUndefined();
		expect(neededLocales(Object.values(refs), "fr", [1, 0])).toEqual([
			"en",
			"fr",
		]);
		expect(neededLocales(Object.values(refs), "de-AT", [1, 0])).toEqual(["de"]);
		expect(neededLocales([[]], "de", [0])).toEqual([]);
	});

	it("uses loaded bodies for definitions without one", () => {
		const title = msg("lazy_title", [
			[0, "en"],
			[1, "fr"],
		]);
		expect(title({}, { locale: "fr" })).toBe("lazy_title");
		registerMessages("en", { lazy_title: [[0, "Title"]] });
		expect(title({}, { locale: "fr" })).toBe("Title");
		registerMessages("fr", { lazy_title: [[1, "Titre"]], other: [[1, "x"]] });
		setContextProvider(() => ({ locale: "fr", sources: [1, 0], epoch: 0 }));
		expect(title()).toBe("Titre");
	});
});

describe("loadMessages on Node", () => {
	it("imports the files with the default loader", async () => {
		const root = { lang: "en", dataset: {} } as unknown as HTMLElement;
		const url = `data:text/javascript,${encodeURIComponent('export default { "node_data": [[0, "From Node"]] };')}`;
		await loadMessages({ en: url }, [[[0, "en"]]], { root });
		expect(msg("node_data", [[0, "en"]])({}, { locale: "en" })).toBe(
			"From Node",
		);
	});
});
