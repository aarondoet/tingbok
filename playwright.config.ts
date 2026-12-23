import { defineConfig, devices } from "@playwright/test";
import { browserConnection } from "./tests/helpers/isolated-browser.ts";

/*
 * End-to-end tests run against the production build (`npm run build` first; `npm run test:e2e`
 * does both). Projects:
 * - chromium: every journey, including those tagged @no-js (they must also work with JavaScript)
 * - firefox, webkit: the smoke journeys (@smoke)
 * - no-js: the journeys that must work without JavaScript (@no-js), with JavaScript disabled
 * - dev-server: the development server with a plugin folder of its own (dev-hot-reload.test.ts), which starts
 *   `vite dev` itself and so runs in a project of its own
 * - visual: screenshots of the component gallery (`visual.test.ts`), compared with baselines made in
 *   CI's Playwright image. It runs in CI and through `npm run test:visual`.
 * Outside CI, the browsers of every project run in CI's Playwright image, in a container with a network of
 * its own (tests/helpers/isolated-browser.ts); `TINGBOK_LOCAL_BROWSER=1` uses the installed ones.
 */

const PORT = 4173;
export const BASE_URL = `http://127.0.0.1:${PORT}`;
const MOCK_OIDC_PORT = 4010;
export const MOCK_OIDC_URL = `http://localhost:${MOCK_OIDC_PORT}`;
const VISUAL = /visual\.test\.ts$/;
/** The development server test: it starts `vite dev` with a plugin folder of its own (its own project). */
const DEV_SERVER = /dev-hot-reload\.test\.ts$/;
const visual = !!process.env.CI || process.env.TINGBOK_VISUAL === "1";

/** The environment of an app instance that `tests/e2e/server.ts` starts on `port`. */
export function appEnv(port: number): Record<string, string> {
	return {
		PORT: String(port),
		HOST: "127.0.0.1",
		PUBLIC_URL: `http://127.0.0.1:${port}`,
		SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
		// The mock OIDC provider below, with its default client.
		OIDC_ISSUER: MOCK_OIDC_URL,
		OIDC_CLIENT_ID: "tingbok-dev",
		OIDC_CLIENT_SECRET: "tingbok-dev-secret",
		OIDC_ADMIN_GROUP: "admin",
		// Stored files of the e2e instances (git-ignored, under .dev/).
		STORAGE_LOCAL_DIR: ".dev/e2e-storage",
		// Short, so the tests see the groups refreshed after a change at the provider.
		GROUPS_REFRESH_INTERVAL_SECONDS: "2",
		// Each test sends its own client address (tests/e2e/test.ts), so tests running in
		// parallel never share the sign-in rate limit.
		ADDRESS_HEADER: "X-Forwarded-For",
		// Small pools: CI's database service keeps PostgreSQL's limit of 100 connections, and the shared
		// server and each worker's own server run two instances apiece. With the defaults (10 for the
		// core, 2 for each plugin, kept open for a minute) they ran out, the plugins' logins were
		// refused, and the plugin admin journeys hung.
		DB_POOL_MAX: "4",
		PLUGIN_DB_IDLE_TIMEOUT_SECONDS: "2",
	};
}

export default defineConfig({
	testDir: "tests/e2e",
	// Starts the browsers, and enables the sample plugin once the instance is up (tests/e2e/global-setup.ts).
	globalSetup: [
		"./tests/helpers/isolated-browser.ts",
		"./tests/e2e/global-setup.ts",
	],
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI
		? [
				["list"],
				["junit", { outputFile: "test-results/e2e-junit.xml" }],
				["html", { open: "never" }],
			]
		: [["list"]],
	use: {
		baseURL: BASE_URL,
		trace: "retain-on-failure",
		connectOptions: browserConnection(process.env),
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
			testIgnore: [VISUAL, DEV_SERVER],
		},
		{
			name: "firefox",
			use: { ...devices["Desktop Firefox"] },
			grep: /@smoke/,
			testIgnore: [VISUAL, DEV_SERVER],
		},
		{
			name: "webkit",
			use: { ...devices["Desktop Safari"] },
			grep: /@smoke/,
			testIgnore: [VISUAL, DEV_SERVER],
		},
		{
			name: "no-js",
			use: { ...devices["Desktop Chrome"], javaScriptEnabled: false },
			grep: /@no-js/,
			testIgnore: [VISUAL, DEV_SERVER],
		},
		{
			name: "dev-server",
			testMatch: DEV_SERVER,
			use: { ...devices["Desktop Chrome"], locale: "en-GB" },
		},
		...(visual
			? [
					{
						name: "visual",
						testMatch: VISUAL,
						use: {
							...devices["Desktop Chrome"],
							locale: "en-GB",
							colorScheme: "light" as const,
						},
						snapshotPathTemplate:
							"{testDir}/__screenshots__/{testFilePath}/{arg}{ext}",
						// Baselines and runs share one browser build and its fonts, so the colour
						// tolerance can be tight (Playwright's default, 0.2, misses a one-step change of
						// a colour token such as primary-700 to primary-600).
						expect: { toHaveScreenshot: { threshold: 0.02 } },
					},
				]
			: []),
	],
	webServer: [
		// The mock OIDC provider first, so the app finds it when it starts.
		{
			command: "node tools/mock-oidc/src/cli.ts",
			url: `${MOCK_OIDC_URL}/__mock/health`,
			env: { MOCK_OIDC_PORT: String(MOCK_OIDC_PORT) },
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
		},
		{
			// The build with a database of its own (DB_* select a server, otherwise a container).
			command: "node tests/e2e/server.ts",
			url: `${BASE_URL}/readyz`,
			env: appEnv(PORT),
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
			// Starting a container can take a while on a cold Docker cache.
			timeout: 180_000,
			// SIGTERM lets the launcher stop the app and remove its database.
			gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
		},
	],
});
