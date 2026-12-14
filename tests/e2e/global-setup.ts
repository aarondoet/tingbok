/*
 * Runs once before the e2e tests, after the instance is up: enables the sample plugin, the people plugin and
 * the attendance plugin, so their client pages are served and its messages are active for every project. The
 * enablement goes through the test route's admin commands and is idempotent, so a rerun against a reused
 * instance is harmless.
 */
import type { FullConfig } from "@playwright/test";

export default async function globalSetup(config: FullConfig): Promise<void> {
	const baseURL = config.projects[0]?.use.baseURL;
	if (!baseURL) throw new Error("The e2e project has no base URL");
	const response = await fetch(
		new URL(
			"/test/plugin-pages?active=fixture:sample,builtin:people,builtin:attendance",
			baseURL,
		),
	);
	if (!response.ok) {
		throw new Error(
			`The sample plugin could not be enabled: HTTP ${response.status}`,
		);
	}
}
