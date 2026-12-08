/*
 * The changes an admin makes on `/admin/plugins`: enable, disable and remove data, through the page's
 * own forms, with and without JavaScript. They change which plugins run, so each worker starts an
 * instance of its own with a database of its own and never touches the one the other tests share.
 *
 * The databases may share one PostgreSQL server (CI), where a plugin's login role belongs to the
 * server: it cannot be dropped while another database grants it something. So the run with JavaScript
 * and the one without each take a plugin that no other instance enables.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appEnv } from "../../playwright.config.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test as base } from "./test.ts";

/** The first port of the instances here; each parallel worker takes the next one. */
const FIRST_PORT = 4200;

const test = base.extend<object, { ownApp: string }>({
	ownApp: [
		// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from this pattern.
		async ({}, use, { parallelIndex }) => {
			const env = appEnv(FIRST_PORT + parallelIndex);
			const url = env.PUBLIC_URL!;
			const server = spawn(process.execPath, ["tests/e2e/server.ts"], {
				env: { ...process.env, ...env },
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

test(
	"an admin enables a plugin, disables it and removes its data",
	{ tag: "@no-js" },
	async ({ page, javaScriptEnabled, gotoHydrated, expectAccessible }) => {
		const { id, title } = javaScriptEnabled
			? { id: "fixture:pack-a", title: "Language pack a" }
			: { id: "fixture:pack-b", title: "Language pack b" };
		const suffix = randomUUID().slice(0, 8);
		const email = `plugin-changes-${suffix}@example.org`;
		await upsertMockUser({
			name: `Charlie Changes ${suffix}`,
			email,
			groups: ["admin"],
		});
		await signInAs(page, email);
		if (javaScriptEnabled) await gotoHydrated("/admin/plugins");
		else await page.goto("/admin/plugins");

		const enable = page.getByRole("button", { name: `Enable ${title}` });
		const disable = page.getByRole("button", { name: `Disable ${title}` });
		const remove = page.getByRole("button", { name: "Remove data" });
		const status = page.getByRole("status");

		await enable.click();
		await expect(disable).toBeVisible();
		await expect(status.getByText(`${title} is enabled.`)).toBeVisible();

		await disable.click();
		// Without JavaScript the forms are sent unconfirmed.
		if (javaScriptEnabled) {
			const dialog = page.getByRole("dialog", {
				name: `Disable ${title}?`,
			});
			await expectAccessible();
			await dialog.getByRole("button", { name: "Disable plugin" }).click();
		}
		await expect(enable).toBeVisible();
		await expect(status.getByText(`${title} is disabled.`)).toBeVisible();

		await remove.click();
		if (javaScriptEnabled) {
			const dialog = page.getByRole("dialog", {
				name: `Remove the data of ${title}?`,
			});
			await dialog.getByRole("textbox").fill(id);
			await dialog.getByRole("button", { name: "Remove data" }).click();
		}
		await expect(
			status.getByText(`The data of ${title} was removed.`),
		).toBeVisible();
		await expect(remove).toHaveCount(0);
		await expectAccessible();
	},
);
