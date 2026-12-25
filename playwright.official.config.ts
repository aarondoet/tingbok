import { defineConfig, devices } from "@playwright/test";
import matrix from "./playwright.matrix.config.ts";
import { appEnv } from "./playwright.config.ts";
import { testedPlugins } from "./scripts/official/folders.ts";

/*
 * The end-to-end tests of the official plugins (`plugins/<name>/tests/e2e/`) and of the fixture that stands in
 * for one, on a build that got them through the image builder (`npm run official:install`). The setup is that
 * of the plugin matrix, with a server and a database of its own (ports 4373 and 4374).
 */

const PORT = 4373;
const [mockOidc, app] = matrix.webServer as [object, object];

export default defineConfig({
	...matrix,
	testDir: ".",
	testMatch: testedPlugins(import.meta.dirname).map(
		(folder) => `${folder}/tests/e2e/**/*.test.ts`,
	),
	timeout: 60_000,
	reporter: process.env.CI
		? [
				["list"],
				["junit", { outputFile: "test-results/official-plugins-junit.xml" }],
			]
		: [["list"]],
	use: { ...matrix.use, baseURL: `http://127.0.0.1:${PORT}` },
	projects: [
		{ name: "official-plugins", use: { ...devices["Desktop Chrome"] } },
	],
	webServer: [
		mockOidc,
		{ ...app, url: `http://127.0.0.1:${PORT}/readyz`, env: appEnv(PORT) },
	] as typeof matrix.webServer,
});
