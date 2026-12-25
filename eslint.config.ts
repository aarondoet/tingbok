import js from "@eslint/js";
import type { Linter } from "eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import tseslint from "typescript-eslint";
import tingbok from "./eslint/plugin.ts";

/*
 * Banned APIs. ESLint replaces a rule's options per matching config block instead of merging them,
 * so each scope below builds its complete list from these pieces.
 */

type Ban = { name: string; message: string };

const DATE: Ban = {
	name: "Date",
	message:
		"Use Temporal (#lib/time/temporal.ts). Date is allowed only in src/lib/time/interop.ts.",
};
const SET_INTERVAL: Ban = {
	name: "setInterval",
	message:
		"No process-local timers for business logic on the server; use a keyed job.",
};
const FETCH: Ban = {
	name: "fetch",
	message:
		"Server-side requests go through the SSRF-guarded wrapper in #lib/server/http/fetch.ts.",
};

/** Only a severity would keep the options of earlier blocks, so an empty list turns the rules off. */
const banRules = (bans: Ban[]): Linter.RulesRecord =>
	bans.length === 0
		? { "no-restricted-globals": "off", "no-restricted-properties": "off" }
		: {
				"no-restricted-globals": ["error", ...bans],
				"no-restricted-properties": [
					"error",
					...bans.map(({ name, message }) => ({
						object: "globalThis",
						property: name,
						message,
					})),
				],
			};

const BUS_IMPLEMENTATION = {
	group: ["**/bus/postgres.ts"],
	message:
		"Only src/lib/server/bus/ knows the bus transport: import from #lib/server/bus/index.ts.",
};

const restrictedImports = (
	extraPaths: Ban[] = [],
	/** Whether importing the bus's transport implementation is banned (everywhere but the bus). */
	banBusImplementation = true,
): Linter.RuleEntry => [
	"error",
	{
		paths: [
			{ name: "moment", message: "Use Temporal." },
			{ name: "dayjs", message: "Use Temporal." },
			{
				name: "tailwind-merge",
				message: "Use tailwind-variants' built-in cn/twMerge.",
			},
			...extraPaths,
		],
		patterns: [
			{
				group: ["$lib", "$lib/**"],
				message: "Use the #lib alias with an explicit file extension.",
			},
			{ group: ["moment/**", "dayjs/**"], message: "Use Temporal." },
			{
				group: ["tailwind-merge/**"],
				message: "Use tailwind-variants' built-in cn/twMerge.",
			},
			...(banBusImplementation ? [BUS_IMPLEMENTATION] : []),
		],
	},
];

const STATELESS =
	"Instances are stateless: use the job queue or limits counted in PostgreSQL.";
const SERVER_IMPORT_BANS: Ban[] = [
	"node-cron",
	"cron",
	"node-schedule",
	"toad-scheduler",
	"express-rate-limit",
	"rate-limiter-flexible",
	"limiter",
	"bottleneck",
	"p-throttle",
].map((name) => ({ name, message: STATELESS }));

const TZ_MESSAGE =
	"Obtain time zones through getTimezone(); process.env.TZ is read only in #lib/time/timezone.ts.";
const PROCESS_ENV =
	"[object.type='MemberExpression'][object.object.name='process'][object.property.name='env']";
const restrictedSyntaxTz: Linter.RuleEntry = [
	"error",
	{
		selector: `MemberExpression${PROCESS_ENV}[property.name='TZ']`,
		message: TZ_MESSAGE,
	},
	{
		selector: `MemberExpression${PROCESS_ENV}[property.value='TZ']`,
		message: TZ_MESSAGE,
	},
	{
		selector:
			"VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > Property[key.name='TZ']",
		message: TZ_MESSAGE,
	},
];

/** The code of the app, the plugin SDK and the official plugins. */
const PRODUCT_CODE = [
	"src/**/*.{ts,svelte}",
	"packages/*/src/**/*.{ts,svelte}",
	"plugins/**/*.{ts,svelte}",
];

export default defineConfig(
	globalIgnores([
		".svelte-kit/",
		"build/",
		// Local development outputs (the bundled seed command, mock OIDC keys).
		".dev/",
		"**/dist/",
		// A plugin packed outside the repository: its generated files and its own install are not here.
		"tests/fixtures/external-plugin/",
		"coverage/",
		"test-results/",
		"playwright-report/",
		".vitest/",
		".vitest-reports/",
		"src/lib/i18n/generated/",
		"src/lib/plugin-runtime/generated/",
		"tests/fixtures/i18n/generated/",
		"**/i18n.gen.*",
	]),
	js.configs.recommended,
	tseslint.configs.recommended,
	svelte.configs.recommended,
	svelte.configs.prettier,
	{
		languageOptions: { globals: { ...globals.browser, ...globals.node } },
	},
	{
		files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
		languageOptions: {
			parserOptions: {
				parser: tseslint.parser,
				extraFileExtensions: [".svelte"],
			},
		},
	},
	{
		plugins: { tingbok },
		rules: {
			...banRules([DATE]),
			"no-restricted-imports": restrictedImports(),
			"no-restricted-syntax": restrictedSyntaxTz,
			"tingbok/require-raw-sql-reason": "error",
			"tingbok/no-svelte-raw-text": "error",
			"tingbok/no-module-level-messages": "error",
			"tingbok/coverage-ignore-exception": "error",
		},
	},
	{
		files: ["src/lib/server/**"],
		rules: {
			...banRules([DATE, SET_INTERVAL, FETCH]),
			"no-restricted-imports": restrictedImports(SERVER_IMPORT_BANS),
		},
	},
	{
		// The bus module is the one place that knows the transport.
		files: ["src/lib/server/bus/**"],
		rules: {
			"no-restricted-imports": restrictedImports(SERVER_IMPORT_BANS, false),
		},
	},
	{
		// Notifications go through the `Bus` interface; tests may use the driver directly.
		files: PRODUCT_CODE,
		ignores: ["src/lib/server/bus/postgres.ts", "**/*.test.ts"],
		rules: { "tingbok/no-bus-transport": "error" },
	},
	{
		// Only the permission policy looks at groups (tests may build and inspect snapshots).
		files: PRODUCT_CODE,
		ignores: ["src/lib/server/permissions/**", "**/*.test.ts"],
		rules: { "tingbok/no-group-checks": "error" },
	},
	{
		// Protocol text is read only through `readProtocolText` (confidentiality rule). The database
		// definitions and the module that owns the text tables are the only other places.
		files: PRODUCT_CODE,
		ignores: [
			"src/lib/server/protocol-access/**",
			"src/lib/server/db/**",
			"**/*.test.ts",
		],
		rules: { "tingbok/no-protocol-text-reads": "error" },
	},
	{
		files: ["src/lib/server/http/fetch.ts"],
		rules: banRules([DATE, SET_INTERVAL]),
	},
	{
		files: ["src/lib/time/interop.ts"],
		rules: banRules([]),
	},
	{
		// Gallery examples and test fixtures: dev-only demo content, never shown to users or
		// translated.
		files: ["**/*.example.svelte", "tests/**/*.svelte"],
		rules: { "tingbok/no-svelte-raw-text": "off" },
	},
	{
		files: ["src/lib/time/timezone.ts"],
		rules: { "no-restricted-syntax": "off" },
	},
);
