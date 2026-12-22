/*
 * The diagnostics page of each locale: every core rule has a heading with its ID in both locales,
 * the generated section is the one the catalogue renders (regenerate with `npm run docs:rules`), and
 * the anchor a help link targets is the heading's.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCatalogues } from "#lib/i18n/compiler/fs.ts";
import { ruleHelpHref } from "#lib/editor/diagnostics/help.ts";
import { CORE_QUICK_FIXES } from "./core-fixes.ts";
import {
	type MessageFile,
	RULES_BEGIN,
	RULES_END,
	renderRuleSection,
	ruleAnchor,
	spliceRuleSection,
} from "./rule-docs.ts";
import { CORE_RULES } from "./rules.ts";

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** Core's messages of a locale: all the files of its catalogue, merged. */
const catalogue = (locale: string) =>
	Object.assign(
		{},
		...readCatalogues(
			fileURLToPath(new URL("../../../messages", import.meta.url)),
		)
			.filter((file) => file.locale === locale)
			.map((file) => JSON.parse(file.text)),
	) as MessageFile;

const messages = { en: catalogue("en"), de: catalogue("de") };
const quickFixRules = new Set(Object.keys(CORE_QUICK_FIXES));

const pages = {
	en: read("docs/en/diagnostics.md"),
	de: read("docs/de/diagnostics.md"),
} as const;

describe("anchors", () => {
	it.each([
		["core/image-alt", "core-image-alt"],
		[
			"builtin:attendance/same-name-guest",
			"builtin-attendance-same-name-guest",
		],
		["acme:style/phrase:asap", "acme-style-phrase-asap"],
	])("%s has the anchor %s", (ruleId, anchor) => {
		expect(ruleAnchor(ruleId)).toBe(anchor);
	});

	it("is the target of the help link of every rule", () => {
		for (const rule of CORE_RULES) {
			expect(ruleHelpHref(rule.id)).toBe(
				`/docs/diagnostics#${ruleAnchor(rule.id)}`,
			);
		}
	});

	it("is unique for every core rule", () => {
		const anchors = CORE_RULES.map((rule) => ruleAnchor(rule.id));
		expect(new Set(anchors).size).toBe(CORE_RULES.length);
	});
});

describe("the diagnostics page in each locale", () => {
	for (const locale of ["en", "de"] as const) {
		it(`has a heading for every core rule in ${locale}`, () => {
			for (const rule of CORE_RULES) {
				expect(pages[locale]).toContain(`\n### ${rule.id}\n`);
			}
		});

		it(`has no heading for a rule that the catalogue does not know in ${locale}`, () => {
			const headings = [...pages[locale].matchAll(/^### (core\/\S+)$/gmu)].map(
				(match) => match[1],
			);
			expect(headings).toEqual(CORE_RULES.map((rule) => rule.id));
		});

		it(`has a generated section that is current in ${locale}`, () => {
			const section = renderRuleSection({
				locale,
				rules: CORE_RULES,
				messages: messages[locale],
				quickFixRules,
			});
			// A stale page fails here: run `npm run docs:rules` and commit the result.
			expect(spliceRuleSection(pages[locale], section)).toBe(pages[locale]);
		});
	}
});

describe("rendering the rules", () => {
	const rule = CORE_RULES.find((item) => item.id === "core/image-alt");

	it("gives the level, the scope, the message and the quick fix of a rule in each locale", () => {
		if (rule === undefined) {
			throw new Error("the catalogue has core/image-alt");
		}
		const en = renderRuleSection({
			locale: "en",
			rules: [rule],
			messages: messages.en,
			quickFixRules,
		});
		expect(en).toContain("### core/image-alt");
		expect(en).toContain("- **Level:** Warning; does not block publishing.");
		expect(en).toContain("- **Applies to:** one agenda block.");
		expect(en).toContain("- **Message:** This image has no alternative text.");
		expect(en).toContain("- **Quick fix:** no.");
		const de = renderRuleSection({
			locale: "de",
			rules: [rule],
			messages: messages.de,
			quickFixRules,
		});
		expect(de).toContain(
			"- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.",
		);
		expect(de).toContain("- **Schnellkorrektur:** nein.");
	});

	it("says which levels block publishing and which of them cannot be ignored", () => {
		const level = (name: string) => {
			const found = CORE_RULES.find((item) => item.level === name);
			if (found === undefined) {
				throw new Error(`no core rule of level ${name}`);
			}
			return found;
		};
		const section = renderRuleSection({
			locale: "en",
			rules: [level("critical"), level("error")],
			messages: messages.en,
			quickFixRules,
		});
		expect(section).toContain("always blocks publishing and cannot be ignored");
		expect(section).toContain(
			"blocks publishing unless it is ignored with a reason",
		);
	});

	it("marks a rule with a quick-fix provider as having one", () => {
		const fixed = CORE_RULES.find((item) => item.id === "core/unknown-flag");
		if (fixed === undefined) {
			throw new Error("the catalogue has core/unknown-flag");
		}
		const section = renderRuleSection({
			locale: "en",
			rules: [fixed],
			messages: messages.en,
			quickFixRules,
		});
		expect(section).toContain(
			"- **Quick fix:** yes, see the quick fixes above.",
		);
	});

	it("shows the placeholders of a message as code", () => {
		const unknown = CORE_RULES.find((item) => item.id === "core/unknown-flag");
		if (unknown === undefined) {
			throw new Error("the catalogue has core/unknown-flag");
		}
		const section = renderRuleSection({
			locale: "en",
			rules: [unknown],
			messages: messages.en,
			quickFixRules,
		});
		expect(section).toContain("The flag `{$flag}` is not known.");
	});

	it("reads a message that is a plain string as well as one with a description", () => {
		const plain = renderRuleSection({
			locale: "en",
			rules: [CORE_RULES[0] as (typeof CORE_RULES)[number]],
			messages: { diagnostic_schema_invalid: "Plain text." },
			quickFixRules: new Set(),
		});
		expect(plain).toContain("- **Message:** Plain text.");
	});

	it("throws for a rule whose message is missing", () => {
		expect(() =>
			renderRuleSection({
				locale: "en",
				rules: [CORE_RULES[0] as (typeof CORE_RULES)[number]],
				messages: {},
				quickFixRules: new Set(),
			}),
		).toThrow(/No message/u);
	});
});

describe("splicing the generated section", () => {
	const page = `head\n${RULES_BEGIN}\nold\n${RULES_END}\ntail\n`;

	it("replaces only the section between the markers", () => {
		expect(spliceRuleSection(page, `${RULES_BEGIN}\nnew\n${RULES_END}`)).toBe(
			`head\n${RULES_BEGIN}\nnew\n${RULES_END}\ntail\n`,
		);
	});

	it("throws when a marker is missing", () => {
		expect(() => spliceRuleSection("no markers", "x")).toThrow(
			/no generated rule section/u,
		);
	});

	it("throws when the end marker comes before the begin marker", () => {
		expect(() =>
			spliceRuleSection(`${RULES_END}\n${RULES_BEGIN}`, "x"),
		).toThrow(/no generated rule section/u);
	});
});
