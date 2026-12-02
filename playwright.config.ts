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
const MOCK_OIDC_PORT = 4010;
export const MOCK_OIDC_URL = `http://localhost:${MOCK_OIDC_PORT}`;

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
			env: {
				PORT: String(PORT),
				HOST: "127.0.0.1",
				PUBLIC_URL: BASE_URL,
				// Nothing connects to the database yet; the values only satisfy the startup check.
				DB_NAME: "tingbok",
				DB_USER: "tingbok",
				DB_PASSWORD: "e2e",
				SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
			},
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
		},
		{
			command: "node tools/mock-oidc/src/cli.ts",
			url: `${MOCK_OIDC_URL}/__mock/health`,
			env: { MOCK_OIDC_PORT: String(MOCK_OIDC_PORT) },
			reuseExistingServer: !process.env.CI,
			stdout: "pipe",
		},
	],
});
