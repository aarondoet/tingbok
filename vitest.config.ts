import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import { browserConnection } from "./tests/helpers/isolated-browser.ts";
import viteConfig from "./vite.config.ts";

/*
 * Test layers (see CONTRIBUTE.md, "Testing"):
 * - unit:        `*.test.ts` next to the code, in Node
 * - component:   `*.svelte.test.ts`, in a real Chromium (Vitest browser mode)
 * - integration: `*.integration.test.ts` and `tests/integration/`, in Node against PostgreSQL 19
 * - multi-instance: `tests/multi-instance/`, several app instances on one database
 * - tooling:     `tests/tooling/`, the lint and format setup and scripts; not part of the coverage
 * - idp:         `tests/idp/`, against real identity providers in containers; run only on request
 *                (`npm run test:idp-keycloak`, nightly in CI), not part of the coverage
 * The coverage of unit, component and integration is merged and must stay at 100%.
 *
 * The component layer runs first, the other layers after it (`sequence.groupOrder`). Starting a
 * Docker container (Testcontainers, in integration tests) adds a network interface, and Chromium
 * then cancels every request in flight (ERR_NETWORK_CHANGED): test modules the browser was still
 * loading fail to import. So no container may start while browser tests run. Outside CI, the browser
 * is also shielded from every other container on the machine: it runs in a container with a network
 * of its own (tests/helpers/isolated-browser.ts; `TINGBOK_LOCAL_BROWSER=1` uses the installed one).
 * Every exclusion below is listed with its reason in COVERAGE_EXCEPTIONS.md.
 */

const UNIT = [
	"src/**/*.test.ts",
	"packages/*/src/**/*.test.ts",
	"tests/helpers/**/*.test.ts",
	"tests/collab/**/*.test.ts",
	"tests/confidentiality/**/*.test.ts",
];
const COMPONENT = [
	"src/**/*.svelte.test.ts",
	"packages/*/src/**/*.svelte.test.ts",
	"tests/helpers/**/*.svelte.test.ts",
];
const INTEGRATION = [
	"src/**/*.integration.test.ts",
	"packages/*/src/**/*.integration.test.ts",
	"tests/integration/**/*.test.ts",
	"tests/confidentiality/**/*.integration.test.ts",
];

export const coverageExclude = [
	"**/*.d.ts",
	"**/*.test.ts",
	"src/app.html",
	"src/error.html",
	"src/lib/i18n/generated/**",
	"**/i18n.gen.*",
	"src/plugins/**/messages/**",
	"src/plugins/**/docs/**",
	"src/plugins/**/drizzle/**",
	"src/plugins/**/package.json",
	"src/plugins/**/api.snapshot.json",
	"src/routes/\\(test\\)/**",
];

export default mergeConfig(
	viteConfig,
	defineConfig({
		test: {
			coverage: {
				provider: "v8",
				include: ["src/**", "packages/*/src/**"],
				exclude: coverageExclude,
				thresholds: { 100: true },
				reporter: ["text", "html", "json-summary", "cobertura"],
			},
			projects: [
				{
					extends: true,
					test: {
						name: "unit",
						// The unit tests of the app's pages load the UI index. The settings form is left out of
						// that module here: rendered on the server, it has branches that no server test can reach
						// (its confirmation dialog opens in the browser), and its component tests cover it.
						alias: [
							{
								find: /^virtual:plugins\/client$/,
								replacement: fileURLToPath(
									new URL(
										"./tests/helpers/plugins-client-empty.ts",
										import.meta.url,
									),
								),
							},
							{
								find: /^@tingbok\/plugin-sdk\/ui$/,
								replacement: fileURLToPath(
									new URL(
										"./packages/plugin-sdk/src/ui/components.ts",
										import.meta.url,
									),
								),
							},
						],
						sequence: { groupOrder: 1 },
						environment: "node",
						include: UNIT,
						exclude: [...COMPONENT, ...INTEGRATION],
					},
				},
				{
					extends: true,
					// Pre-bundle what the browser tests load: a dependency found only while tests run
					// (temporal-polyfill is loaded through a dynamic import) makes Vite re-bundle and
					// reload the page, which fails the test files being imported at that moment.
					// A dependency found only while the tests run makes Vite reload the page under them, so
					// the ones that most tests need are named here.
					optimizeDeps: {
						include: [
							"temporal-polyfill",
							"tailwind-variants",
							"axe-core",
							"@aarondoet/svelte-enhanced-form",
							"@codemirror/autocomplete",
							"@codemirror/commands",
							"@codemirror/lang-markdown",
							"@codemirror/lint",
							"@codemirror/state",
							"@codemirror/view",
							"@tiptap/core",
							"@tiptap/pm/keymap",
							"@tiptap/pm/model",
							"@tiptap/pm/state",
							"@tiptap/pm/view",
							"@y/codemirror",
							"@y/protocols/awareness",
							"@y/y",
							"drizzle-orm/pg-core",
							"mdast-util-gfm-autolink-literal",
							"mdast-util-gfm-footnote",
							"mdast-util-gfm-strikethrough",
							"mdast-util-gfm-table",
							"micromark-extension-gfm-autolink-literal",
							"micromark-extension-gfm-footnote",
							"micromark-extension-gfm-strikethrough",
							"micromark-extension-gfm-table",
							"micromark-util-character",
							"micromark-util-symbol",
							"remark-frontmatter",
							"remark-parse",
							"remark-stringify",
							"semver",
							"unified",
							"valibot",
							"yaml",
						],
					},
					test: {
						name: "component",
						// "list" runs the setup file's afterEach, which unmounts, before a test file's own.
						sequence: { groupOrder: 0, hooks: "list" },
						include: COMPONENT,
						globalSetup: ["tests/helpers/isolated-browser.ts"],
						setupFiles: ["tests/helpers/component-setup.ts"],
						browser: {
							enabled: true,
							headless: true,
							provider: playwright({
								connectOptions: browserConnection(process.env),
							}),
							instances: [{ browser: "chromium" }],
							commands: {
								setPointer: (await import("./tests/helpers/pointer-command.ts"))
									.setPointer,
							},
						},
					},
				},
				{
					extends: true,
					test: {
						name: "integration",
						sequence: { groupOrder: 1 },
						environment: "node",
						include: INTEGRATION,
						globalSetup: ["tests/helpers/postgres-global.ts"],
						testTimeout: 30_000,
						hookTimeout: 120_000,
					},
				},
				{
					extends: true,
					test: {
						name: "multi-instance",
						sequence: { groupOrder: 1 },
						environment: "node",
						include: ["tests/multi-instance/**/*.test.ts"],
						globalSetup: ["tests/helpers/postgres-global.ts"],
						testTimeout: 60_000,
						hookTimeout: 120_000,
					},
				},
				{
					test: {
						name: "tooling",
						sequence: { groupOrder: 1 },
						environment: "node",
						include: ["tests/tooling/**/*.test.ts", "tools/*/src/**/*.test.ts"],
						// Several tests start Node and git processes; a loaded CI runner needs more than 5 s.
						testTimeout: 30_000,
					},
				},
				{
					extends: true,
					test: {
						name: "idp",
						sequence: { groupOrder: 1 },
						environment: "node",
						include: ["tests/idp/**/*.test.ts"],
						globalSetup: ["tests/helpers/postgres-global.ts"],
						testTimeout: 60_000,
						hookTimeout: 240_000,
					},
				},
			],
		},
	}),
);
