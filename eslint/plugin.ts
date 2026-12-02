import type { ESLint } from "eslint";
import noSvelteRawText from "./rules/no-svelte-raw-text.ts";
import requireRawSqlReason from "./rules/require-raw-sql-reason.ts";

/** Project-specific lint rules. */
const plugin: ESLint.Plugin = {
	meta: { name: "tingbok" },
	rules: {
		"no-svelte-raw-text": noSvelteRawText,
		"require-raw-sql-reason": requireRawSqlReason,
	},
};

export default plugin;
