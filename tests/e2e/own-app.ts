import { spawn } from "node:child_process";
import { once } from "node:events";
import { appEnv } from "../../playwright.config.ts";
import { expect, test as base } from "./test.ts";

/*
 * A test file whose worker starts an app instance of its own, with a database of its own, for journeys that
 * change which plugins run (the shared instance is used by the other journeys). Each parallel worker takes
 * the next two ports after `firstPort`, because `server.ts` starts two instances; the instance's URL is the page's base URL. `more` adds environment variables.
 */
export function ownAppTest(
	firstPort: number,
	more: Record<string, string> = {},
) {
	return base.extend<object, { ownApp: string }>({
		ownApp: [
			// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from this pattern.
			async ({}, use, { parallelIndex }) => {
				const env = appEnv(firstPort + 2 * parallelIndex);
				const url = env.PUBLIC_URL!;
				const server = spawn(process.execPath, ["tests/e2e/server.ts"], {
					env: { ...process.env, ...env, ...more },
					stdio: "inherit",
				});
				const exited = once(server, "exit");
				try {
					await expect
						.poll(
							() =>
								fetch(`${url}/readyz`).then(
									(response) => response.status,
									() => 0,
								),
							{ timeout: 180_000 },
						)
						.toBe(200);
					await use(url);
				} finally {
					// SIGTERM lets the launcher stop the app and remove its database.
					server.kill("SIGTERM");
					await exited;
				}
			},
			// Starting a database container can take a while on a cold Docker cache.
			{ scope: "worker", timeout: 200_000 },
		],
		baseURL: async ({ ownApp }, use) => {
			await use(ownApp);
		},
	});
}
