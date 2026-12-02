import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/coverage-ignore-exception.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		ecmaVersion: "latest",
		sourceType: "module",
	},
});

const options = [
	{ exceptionsFile: "tests/tooling/fixtures/coverage-exceptions.md" },
];
const listed = "src/lib/listed.ts";
const unlisted = "src/lib/unlisted.ts";

ruleTester.run("coverage-ignore-exception", rule, {
	valid: [
		{ code: "const a = 1; // ignore this line", filename: unlisted, options },
		{ code: "// the v8 engine\nconst a = 1;", filename: unlisted, options },
		{
			code: "/* v8 ignore next -- the browser never lacks crypto */\nif (!crypto) throw new Error();",
			filename: listed,
			options,
		},
		{
			code: "/* v8 ignore start -- reason */\nf();\n/* v8 ignore stop -- reason */",
			filename: listed,
			options,
		},
		{
			code: "// istanbul ignore else -- reason\nif (a) b();",
			filename: listed,
			options,
		},
	],
	invalid: [
		{
			code: "/* v8 ignore next */\nif (a) b();",
			filename: listed,
			options,
			errors: [{ messageId: "missingReason" }],
		},
		{
			code: "/* v8 ignore next -- */\nif (a) b();",
			filename: listed,
			options,
			errors: [{ messageId: "missingReason" }],
		},
		{
			code: "/* v8 ignore next -- a reason */\nif (a) b();",
			filename: unlisted,
			options,
			errors: [{ messageId: "notListed" }],
		},
		{
			code: "/* c8 ignore next -- a reason */\nif (a) b();\n/* @preserve istanbul ignore next -- a reason */\nif (c) d();",
			filename: unlisted,
			options,
			errors: [{ messageId: "notListed" }, { messageId: "notListed" }],
		},
		{
			code: "/* v8 ignore next -- a reason */\nif (a) b();",
			filename: listed,
			options: [{ exceptionsFile: "does-not-exist.md" }],
			errors: [{ messageId: "notListed" }],
		},
		{
			code: "/* v8 ignore next -- a reason */\nif (a) b();",
			filename: "COVERAGE_EXCEPTIONS.md.ts",
			errors: [{ messageId: "notListed" }],
		},
	],
});
