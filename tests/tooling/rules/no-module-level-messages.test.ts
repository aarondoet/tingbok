import { RuleTester } from "eslint";
import svelteParser from "svelte-eslint-parser";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/no-module-level-messages.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const IMPORT = 'import { m } from "#lib/i18n/generated/messages.js";\n';
const error = { messageId: "moduleLevel" };

new RuleTester({
	languageOptions: { parser: tseslint.parser, sourceType: "module" },
}).run("no-module-level-messages (TypeScript)", rule, {
	valid: [
		`${IMPORT}export const label = m.save;`,
		`${IMPORT}export function title() { return m.title(); }`,
		`${IMPORT}export const parts = () => m.cta.parts({ url: "/" });`,
		`${IMPORT}class A { label = m.save(); }`,
		`${IMPORT}const x = m.save.key;`,
		`${IMPORT}const y = m["save"]();`,
		`${IMPORT}const z = foo(m);`,
		'import { m } from "./i18n.gen.js";\nexport const f = () => m.title();',
		'import close from "virtual:i18n/m/ui_close";\nexport const f = () => close();',
		'import close from "virtual:i18n/m/ui_close";\nexport const ref = close;',
		'import { m } from "./elsewhere.js";\nm.title();',
		'import { m as messages } from "#lib/i18n/generated/messages.js";\nconst n = { title: () => "" };\nn.title();',
		'import { other } from "#lib/i18n/generated/messages.js";\nother();',
		'import * as all from "virtual:i18n/m/x";\nall.default();',
	],
	invalid: [
		{ code: `${IMPORT}export const title = m.title();`, errors: [error] },
		{ code: `${IMPORT}const p = m.cta.parts({ url: "/" });`, errors: [error] },
		{ code: `${IMPORT}class A { static label = m.save(); }`, errors: [error] },
		{
			code: 'import { m as t } from "#lib/i18n/generated/messages.js";\nconst s = t.save();',
			errors: [error],
		},
		{
			code: 'import { m } from "../i18n.gen.js";\nconst s = m.title();',
			errors: [error],
		},
		{
			code: 'import close from "virtual:i18n/m/ui_close";\nconst c = close();\nconst d = close.parts();',
			errors: [error, error],
		},
	],
});

new RuleTester({
	languageOptions: {
		parser: svelteParser,
		parserOptions: { parser: tseslint.parser },
	},
}).run("no-module-level-messages (Svelte)", rule, {
	valid: [
		{
			filename: "A.svelte",
			code: `<script lang="ts">\n${IMPORT}const title = m.title();\n</script>\n<p>{m.save()}</p>`,
		},
		{
			filename: "B.svelte",
			code: `<script module lang="ts">\n${IMPORT}export const label = m.save;\n</script>`,
		},
	],
	invalid: [
		{
			filename: "C.svelte",
			code: `<script module lang="ts">\n${IMPORT}export const label = m.save();\n</script>`,
			errors: [error],
		},
		{
			filename: "D.svelte",
			code: `<script context="module" lang="ts">\n${IMPORT}const label = m.save();\n</script>`,
			errors: [error],
		},
	],
});
