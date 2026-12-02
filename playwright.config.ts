import { defineConfig, devices } from "@playwright/test";

/*
 * End-to-end tests run against the production build (`npm run build` first; `npm run test:e2e`
 * does both). Projects:
 * - chromium: every journey, including those tagged @no-js (they must also work with JavaScript)
 * - firefox, webkit: the smoke journeys (@smoke)
 * - no-js: the journeys that must work without JavaScript (@no-js), with JavaScript disabled
 */

const PORT = 4173;
export const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
	testDir: "tests/e2e",
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI
		? [
				["list"],
				["junit", { outputFile: "test-results/e2e-junit.xml" }],
				["html", { open: "never" }],
			]
		: [["list"]],
	use: { baseURL: BASE_URL, trace: "retain-on-failure" },
	projects: [
		{ name: "chromium", use: { ...devices["Desktop Chrome"] } },
		{ name: "firefox", use: { ...devices["Desktop Firefox"] }, grep: /@smoke/ },
		{ name: "webkit", use: { ...devices["Desktop Safari"] }, grep: /@smoke/ },
		{
			name: "no-js",
			use: { ...devices["Desktop Chrome"], javaScriptEnabled: false },
			grep: /@no-js/,
		},
	],
	webServer: [
		{
			command: "node build/server.js",
			url: `${BASE_URL}/healthz`,
			env: { PORT: String(PORT), HOST: "127.0.0.1", ORIGIN: BASE_URL },
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
		},
		// The mock OIDC provider joins here once it exists; until then loginAs() is a stub.
	],
});
