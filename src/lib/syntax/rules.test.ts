/*
 * The core rule catalogue: every rule of the table in the document format's lint section, with its
 * level and scope, and a message in both locales for each of them.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCatalogues } from "#lib/i18n/compiler/fs.ts";
import { CORE_RULES, coreRule } from "./rules.ts";

/** The table of core rules: ID, level and scope, in the order of the rule table. */
const TABLE: readonly (readonly [string, string, string])[] = [
	["core/schema-invalid", "error", "block"],
	["core/date-missing", "critical", "block"],
	["core/date-ambiguous", "critical", "block"],
	["core/duplicate-id", "critical", "document"],
	["core/body-not-allowed", "error", "block"],
	["core/lint-crashed", "critical", "block"],
	["core/unknown-block", "critical", "block"],
	["core/nesting", "critical", "block"],
	["core/external-image", "critical", "document"],
	["core/image-attachment", "critical", "document"],
	["core/image-alt", "warn", "block"],
	["core/unknown-id", "error", "document"],
	["core/unresolved-mention", "warn", "block"],
	["core/ambiguous-mention", "warn", "block"],
	["core/archived-reference", "info", "block"],
	["core/assignees-without-people", "warn", "block"],
	["core/vote-unknown-name", "warn", "block"],
	["core/guest-vote", "info", "block"],
	["core/majority-placeholder-not-allowed", "error", "block"],
	["core/majority-not-evaluable", "warn", "block"],
	["core/unknown-category", "warn", "block"],
	["core/unknown-proposer", "warn", "block"],
	["core/proposer-absent", "info", "block"],
	["core/reminder-relative", "info", "block"],
	["core/reminder-in-past", "warn", "block"],
	["core/unknown-key", "warn", "block"],
	["core/internal-title", "info", "block"],
	["core/redundant-internal", "info", "document"],
	["core/unknown-flag", "warn", "block"],
	["core/unknown-status", "warn", "block"],
	["core/malformed-attributes", "warn", "block"],
	["core/status-reopened", "info", "document"],
	["core/id-body-changed", "info", "document"],
	["core/malformed-suppression", "warn", "document"],
	["core/unknown-rule-id", "warn", "document"],
	["core/unsuppressible", "warn", "document"],
	["core/unused-suppression", "info", "document"],
];

function messagesOf(locale: "en" | "de"): Record<string, unknown> {
	const dir = fileURLToPath(new URL("../../../messages", import.meta.url));
	return Object.assign(
		{},
		...readCatalogues(dir)
			.filter((file) => file.locale === locale)
			.map((file) => JSON.parse(file.text)),
	) as Record<string, unknown>;
}

describe("core rule catalogue", () => {
	it("has every rule of the table once", () => {
		expect(CORE_RULES.map((rule) => rule.id)).toEqual(TABLE.map(([id]) => id));
	});

	it.each(TABLE)("%s has its level and scope", (id, level, scope) => {
		expect(coreRule(id)).toMatchObject({ id, level, scope });
	});

	it("looks up nothing for an unknown ID", () => {
		expect(coreRule("core/no-such-rule")).toBeUndefined();
		expect(coreRule("acme:style/phrase")).toBeUndefined();
	});

	it("names a message for every rule, in English and German", () => {
		const en = messagesOf("en");
		const de = messagesOf("de");
		for (const rule of CORE_RULES) {
			expect(en, rule.id).toHaveProperty(rule.message);
			expect(de, rule.id).toHaveProperty(rule.message);
		}
	});

	it("uses only the inputs a diagnostic may show: anchor text or registry constants", () => {
		// The message inputs of §4.17: text inside the diagnostic's own anchor (a key, a flag, a
		// language, a status character, an ID, a rule ID named by a suppression), or a registry
		// constant (a node kind, a plugin, a check). A new input is added here only after review.
		const ALLOWED = new Set([
			"char",
			"check",
			"flag",
			"inner",
			"key",
			"lang",
			"outer",
			"plugin",
			"ruleId",
		]);
		for (const locale of ["en", "de"] as const) {
			const messages = messagesOf(locale);
			for (const [key, value] of Object.entries(messages)) {
				if (!key.startsWith("diagnostic_")) continue;
				const text = (value as { message: string }).message;
				for (const [, name] of text.matchAll(/\{\$([a-zA-Z_]+)/g)) {
					expect(ALLOWED, `${locale} ${key} uses ${name}`).toContain(name);
				}
			}
		}
	});

	it("gives every rule a message key of its own", () => {
		const keys = CORE_RULES.map((rule) => rule.message);
		expect(new Set(keys).size).toBe(keys.length);
	});
});
