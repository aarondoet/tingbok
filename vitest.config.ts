import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

/*
 * Test layers (see CONTRIBUTE.md, "Testing"):
 * - unit:        `*.test.ts` next to the code, in Node
 * - component:   `*.svelte.test.ts`, in a real Chromium (Vitest browser mode)
 * - integration: `*.integration.test.ts` and `tests/integration/`, in Node against PostgreSQL 19
 * - multi-instance: `tests/multi-instance/`, several app instances on one database
 * - tooling:     `tests/tooling/`, the lint and format setup and scripts; not part of the coverage
 * The coverage of unit, component and integration is merged and must stay at 100%.
 * Every exclusion below is listed with its reason in COVERAGE_EXCEPTIONS.md.
 */

const UNIT = [
	"src/**/*.test.ts",
	"packages/*/src/**/*.test.ts",
	"tests/helpers/**/*.test.ts",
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
];

/*
 * Server-only modules never run in the browser. The component layer would still report them,
 * transformed for the browser (a `node:` import becomes an extra uncovered statement), and that
 * entry would spoil the merged report. CI's component job sets COVERAGE_LAYER=component; the Node
 * layers cover these files.
 */
const SERVER_ONLY = [
	"src/lib/server/**",
	"src/hooks.server.ts",
	"src/**/+server.ts",
	"src/**/*.server.ts",
	"src/env.ts",
];

export const coverageExclude = [
	"**/*.d.ts",
	"**/*.test.ts",
	"src/app.html",
	"src/lib/i18n/generated/**",
	"**/i18n.gen.*",
	"src/routes/\\(test\\)/**",
];

export default mergeConfig(
	viteConfig,
	defineConfig({
		test: {
			coverage: {
				provider: "v8",
				include: ["src/**", "packages/*/src/**"],
				exclude: [
					...coverageExclude,
					...(process.env.COVERAGE_LAYER === "component" ? SERVER_ONLY : []),
				],
				thresholds: { 100: true },
				reporter: ["text", "html", "json-summary", "cobertura"],
			},
			projects: [
				{
					extends: true,
					test: {
						name: "unit",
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
					optimizeDeps: {
						include: ["temporal-polyfill", "tailwind-variants", "axe-core"],
					},
					test: {
						name: "component",
						include: COMPONENT,
						setupFiles: ["tests/helpers/component-setup.ts"],
						browser: {
							enabled: true,
							headless: true,
							provider: playwright(),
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
						environment: "node",
						include: ["tests/tooling/**/*.test.ts", "tools/*/src/**/*.test.ts"],
					},
				},
			],
		},
	}),
);
