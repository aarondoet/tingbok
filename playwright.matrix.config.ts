import { defineConfig, devices } from "@playwright/test";
import { appEnv } from "./playwright.config.ts";
import { browserConnection } from "./tests/helpers/isolated-browser.ts";

/*
 * The plugin matrix (tests/matrix/): a smoke journey for each plugin configuration, through two instances
 * on one database. It has a server of its own (its own database, ports 4273 and 4274), so enabling and
 * disabling plugins here never disturbs the end-to-end suite, which enables every built-in for its run.
 * The test route `/test/plugin-pages` needs the build with test routes (`npm run test:plugin-matrix`
 * builds it), as the end-to-end tests do.
 */

const PORT = 4273;
const MOCK_OIDC_PORT = 4010;
const MOCK_OIDC_URL = `http://localhost:${MOCK_OIDC_PORT}`;

export default defineConfig({
	testDir: "tests/matrix",
	globalSetup: "./tests/helpers/isolated-browser.ts",
	// Each configuration starts with a migrated database and sets its own plugins; a run stays serial.
	workers: 1,
	// One configuration is a few dozen requests and page loads, and it may restart its plugins.
	timeout: 180_000,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI
		? [
				["list"],
				["junit", { outputFile: "test-results/plugin-matrix-junit.xml" }],
			]
		: [["list"]],
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		trace: "retain-on-failure",
		connectOptions: browserConnection(process.env),
	},
	projects: [
		{
			name: "plugin-matrix",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: [
		{
			// The mock OIDC provider first, so the app finds it when it starts.
			command: "node tools/mock-oidc/src/cli.ts",
			url: `${MOCK_OIDC_URL}/__mock/health`,
			env: { MOCK_OIDC_PORT: String(MOCK_OIDC_PORT) },
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
		},
		{
			// Two instances (PORT and PORT + 1) on a database of its own, as tests/e2e/server.ts starts them.
			command: "node tests/e2e/server.ts",
			url: `http://127.0.0.1:${PORT}/readyz`,
			env: appEnv(PORT),
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
			timeout: 180_000,
			gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
		},
	],
});
