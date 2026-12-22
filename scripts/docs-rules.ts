/*
 * Regenerates the rule section of the diagnostics page in each locale from the core registry, the
 * messages and the quick-fix table. Usage: `npm run docs:rules`. A unit test fails when a committed
 * page is stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readCatalogues } from "../src/lib/i18n/compiler/fs.ts";
import { CORE_QUICK_FIXES } from "../src/lib/syntax/core-fixes.ts";
import {
	renderRuleSection,
	spliceRuleSection,
	type MessageFile,
} from "../src/lib/syntax/rule-docs.ts";
import { CORE_RULES } from "../src/lib/syntax/rules.ts";

const root = new URL("../", import.meta.url);
const quickFixRules = new Set(Object.keys(CORE_QUICK_FIXES));

for (const locale of ["en", "de"] as const) {
	const messages: MessageFile = Object.assign(
		{},
		...readCatalogues(fileURLToPath(new URL("messages", root)))
			.filter((file) => file.locale === locale)
			.map((file) => JSON.parse(file.text)),
	);
	const page = new URL(`docs/${locale}/diagnostics.md`, root);
	const section = renderRuleSection({
		locale,
		rules: CORE_RULES,
		messages,
		quickFixRules,
	});
	writeFileSync(page, spliceRuleSection(readFileSync(page, "utf8"), section));
	console.log(`Wrote the rule section of docs/${locale}/diagnostics.md`);
}
