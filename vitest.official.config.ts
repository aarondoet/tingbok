import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import { testedPlugins } from "./scripts/official/folders.ts";
import { browserDependencies } from "./tests/helpers/browser-dependencies.ts";
import { browserConnection } from "./tests/helpers/isolated-browser.ts";
import { officialMessages } from "./tests/helpers/official-messages.ts";
import { setPointer } from "./tests/helpers/pointer-command.ts";
import viteConfig from "./vite.config.ts";

/*
 * The tests of the official plugins (`plugins/`) and of the fixture that stands in for one. They have a run
 * and a coverage gate of their own, because the plugins are not in the default build (CONTRIBUTE.md,
 * "Official plugins"):
 * - `npm run official:test`: the unit, component and integration layers with 100% coverage;
 * - `npm run official:test:installed`: the multi-instance layer (and Playwright's e2e layer), on a build that
 *   got the plugins through the image builder.
 * The layers are told apart by file name as in vitest.config.ts, and run in the same order.
 */

const folders = testedPlugins(import.meta.dirname);
const inPlugins = (pattern: string) =>
	folders.map((folder) => `${folder}/${pattern}`);

const COMPONENT = [
	...inPlugins("**/*.svelte.test.ts"),
	// What all official plugins have in common.
	"tests/official/**/*.svelte.test.ts",
];
const INTEGRATION = inPlugins("**/*.integration.test.ts");
const MULTI_INSTANCE = inPlugins("tests/multi-instance/**/*.test.ts");
const E2E = inPlugins("tests/e2e/**");
const NOT_OURS = "**/node_modules/**";

/** Listed with their reasons in COVERAGE_EXCEPTIONS.md. */
export const officialCoverageExclude = [
	"**/node_modules/**",
	"**/*.d.ts",
	"**/*.test.ts",
	"**/i18n.gen.*",
	"**/drizzle/**",
];

/** Gives the run a temporary folder of its own. Every project lists it, because any one can run alone. */
const RUN_FOLDER = "tests/helpers/run-folder.ts";

export default mergeConfig(
	{
		...viteConfig,
		// Vitest names its caches after the projects: without a folder of its own, this run and the app's would
		// overwrite each other's while both run.
		cacheDir: "node_modules/.vite-official",
		// Before the app's own message resolver, which does not know the plugins' keys.
		plugins: [
			officialMessages(import.meta.dirname, folders),
			...(viteConfig.plugins ?? []),
		],
	},
	defineConfig({
		test: {
			coverage: {
				provider: "v8",
				include: inPlugins("**/*.{ts,svelte}"),
				exclude: officialCoverageExclude,
				thresholds: { 100: true },
				reporter: ["text", "json-summary", "cobertura"],
				// Not in coverage/, which the app's test run empties.
				reportsDirectory: ".vitest/coverage-official",
			},
			projects: [
				{
					extends: true,
					test: {
						name: "unit",
						globalSetup: [RUN_FOLDER],
						sequence: { groupOrder: 1 },
						environment: "node",
						include: inPlugins("**/*.test.ts"),
						exclude: [
							NOT_OURS,
							...COMPONENT,
							...INTEGRATION,
							...MULTI_INSTANCE,
							...E2E,
						],
					},
				},
				{
					extends: true,
					optimizeDeps: { include: browserDependencies },
					test: {
						name: "component",
						sequence: { groupOrder: 0, hooks: "list" },
						include: COMPONENT,
						exclude: [NOT_OURS],
						globalSetup: [RUN_FOLDER, "tests/helpers/isolated-browser.ts"],
						setupFiles: ["tests/helpers/component-setup.ts"],
						browser: {
							enabled: true,
							headless: true,
							provider: playwright({
								connectOptions: browserConnection(process.env),
							}),
							instances: [{ browser: "chromium" }],
							commands: { setPointer },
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
						exclude: [NOT_OURS],
						globalSetup: [RUN_FOLDER, "tests/helpers/postgres-global.ts"],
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
						include: MULTI_INSTANCE,
						exclude: [NOT_OURS],
						globalSetup: [RUN_FOLDER, "tests/helpers/postgres-global.ts"],
						testTimeout: 60_000,
						hookTimeout: 120_000,
					},
				},
			],
		},
	}),
);
