/*
 * Runs once before the e2e tests, after the instance is up: enables the sample plugin, the people plugin, the
 * attendance plugin, the mail plugin, the calendar plugin, the meetings plugin, the todos plugin and the motions
 * plugin, so their client pages are served, their rule actions are offered and their messages are active for
 * every project. The
 * enablement goes through the test route's admin commands and is idempotent, so a rerun against a reused
 * instance is harmless.
 */
import type { FullConfig } from "@playwright/test";
import { shareMailCatcher } from "../helpers/mailpit.ts";
import { MOCK_OIDC_URL } from "../helpers/login.ts";

export default async function globalSetup(
	config: FullConfig,
): Promise<() => Promise<void>> {
	// One mail catcher for every file: the mail settings are global, so files must not each start their own.
	const stopMailCatcher = await shareMailCatcher();
	const baseURL = config.projects[0]?.use.baseURL;
	if (!baseURL) throw new Error("The e2e project has no base URL");
	// The mock identity provider keeps every user it was given. Outside CI it is reused across runs, so its
	// login page would grow with each run (the accessibility check walks it); reload the seeded users first.
	const reset = await fetch(new URL("/__mock/reset", MOCK_OIDC_URL), {
		method: "POST",
	});
	if (!reset.ok) {
		throw new Error(
			`The mock identity provider could not be reset: HTTP ${reset.status}`,
		);
	}
	const response = await fetch(
		new URL(
			"/test/plugin-pages?active=fixture:sample,builtin:people,builtin:attendance,builtin:mail,builtin:calendar,builtin:meetings,builtin:todos,builtin:motions,builtin:search,builtin:retention",
			baseURL,
		),
	);
	if (!response.ok) {
		throw new Error(
			`The sample plugin could not be enabled: HTTP ${response.status}`,
		);
	}
	return stopMailCatcher;
}
