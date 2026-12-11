import type { ESLint } from "eslint";
import coverageIgnoreException from "./rules/coverage-ignore-exception.ts";
import noBusTransport from "./rules/no-bus-transport.ts";
import noGroupChecks from "./rules/no-group-checks.ts";
import noModuleLevelMessages from "./rules/no-module-level-messages.ts";
import noProtocolTextReads from "./rules/no-protocol-text-reads.ts";
import noSvelteRawText from "./rules/no-svelte-raw-text.ts";
import requireRawSqlReason from "./rules/require-raw-sql-reason.ts";

/** Project-specific lint rules. */
const plugin: ESLint.Plugin = {
	meta: { name: "tingbok" },
	rules: {
		"coverage-ignore-exception": coverageIgnoreException,
		"no-bus-transport": noBusTransport,
		"no-group-checks": noGroupChecks,
		"no-module-level-messages": noModuleLevelMessages,
		"no-protocol-text-reads": noProtocolTextReads,
		"no-svelte-raw-text": noSvelteRawText,
		"require-raw-sql-reason": requireRawSqlReason,
	},
};

export default plugin;
