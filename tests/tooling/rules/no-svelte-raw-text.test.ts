import { RuleTester } from "eslint";
import svelteParser from "svelte-eslint-parser";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/no-svelte-raw-text.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: {
		parser: svelteParser,
		ecmaVersion: "latest",
		sourceType: "module",
	},
});

const filename = "Component.svelte";
const v = (code: string) => ({ code, filename });
const x = (code: string, count = 1) => ({
	code,
	filename,
	errors: Array.from({ length: count }, () => ({ messageId: "rawText" })),
});

ruleTester.run("no-svelte-raw-text", rule, {
	valid: [
		v("<p>{m.greeting()}</p>"),
		v("<p> · </p>"),
		v("<p>42 %</p>"),
		v("<p>—</p>\n<span>  </span>"),
		v('<img alt={m.logoAlt()} src="/logo.svg" />'),
		v('<div class="flex gap-2" data-testid="shell"></div>'),
		v('<button aria-label={m.close()} type="button">×</button>'),
		v('<script lang="ts">\n\tconst s = "Hello";\n</script>\n<p>{s}</p>'),
		v("<style>\n\tp::after { content: 'x'; }\n</style>"),
		v('<input placeholder="" />'),
		v("<p>{count}</p>"),
	],
	invalid: [
		x("<p>Hello</p>"),
		x("<p>{m.a()} und mehr</p>"),
		x("<p>Größe</p>"),
		x('<img alt="Logo" src="/logo.svg" />'),
		x('<input placeholder="Search" />'),
		x('<button aria-label="Close">×</button>'),
		x('<span title="Tip {n}"></span>'),
		x('<p>{"Hello"}</p>'),
		x("<p>{`Hello`}</p>"),
		x('<span title={"Tip"}></span>'),
		x("<h1>Title</h1>\n<p>Body</p>", 2),
	],
});
