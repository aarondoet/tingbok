import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appEnv } from "../../playwright.config.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import type { APIRequestContext } from "@playwright/test";
import { expect as playwrightExpect, test as base } from "./test.ts";

/*
 * The development server with a plugin folder outside the host (`plugins.local.ts`, a `path:` entry), as
 * `npm run dev` runs it. The test writes the folder and the git-ignored `plugins.local.ts`, starts the dev
 * server (dev-server.ts) on its own port and edits the folder: each edit must reach the running app as
 * described in ADR 0045 (client code by hot update, a message by a reload, a server entry by running its
 * setup again, a failing setup by keeping the plugin disabled until it is fixed). This project runs only
 * this file (`dev-server` in playwright.config.ts).
 */

const repo = fileURLToPath(new URL("../../", import.meta.url));
const pluginsLocal = join(repo, "plugins.local.ts");
/** The dev server's port; a worker takes the next one (only one worker runs this file). */
const DEV_PORT = 4600;
const NS = "hotreload";
const NAME = "sample";
const ROUTE = `/p/x/${NS}/${NAME}/hello`;
const GREETING = `/api/v1/plugins/${NS}/${NAME}/greeting`;

type Version = {
	heading: string;
	client: string;
	greeting: string;
	/** A setup that throws, to check that the plugin stays disabled. */
	broken?: boolean;
};

/** The plugin's files for one version of the edits: the folder is a plugin with a page and a route. */
function pluginFiles(version: Version): Record<string, string> {
	return {
		"package.json": `${JSON.stringify(
			{
				name: "tingbok-hot-reload-fixture",
				version: "0.1.0",
				private: true,
				type: "module",
				tingbokPlugin: {
					id: `${NS}:${NAME}`,
					manifest: "./manifest.ts",
					server: "./server.ts",
					client: "./client.ts",
				},
			},
			null,
			"\t",
		)}\n`,
		"manifest.ts": `import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "${NS}:${NAME}",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
});
`,
		"client.ts": `import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Page from "./Page.svelte";

export default defineClient(({ ui }) => {
	ui.route("/hello", Page, { public: true, title: m.title });
});
`,
		"Page.svelte": `<script lang="ts">
	import { Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
</script>

<Heading level={1}>{m.heading()}</Heading>
<P>${version.client}</P>
`,
		"server.ts": `import { defineServer } from "@tingbok/plugin-sdk";

export default defineServer({
	manifest: {},
	actions: {},
	setup: ({ routes }) => {
${version.broken ? '\t\tthrow new Error("The setup is broken on purpose.");\n' : ""}		routes.add({
			method: "GET",
			path: "/greeting",
			auth: "public",
			handler: async () =>
				new Response(${JSON.stringify(version.greeting)}, {
					headers: { "content-type": "text/plain" },
				}),
		});
	},
});
`,
		"messages/en.json": `${JSON.stringify(
			{
				title: "Hot reload",
				description: "A plugin of the development server test.",
				heading: version.heading,
			},
			null,
			"\t",
		)}\n`,
	};
}

/**
 * Writes the files whose content changed. A rewrite of an unchanged file is a change to the watcher (the
 * manifest or the server entry reloads the page), so only the edited files are written.
 */
async function writeFiles(
	folder: string,
	files: Record<string, string>,
): Promise<void> {
	for (const [file, content] of Object.entries(files)) {
		const path = join(folder, file);
		if ((await readFile(path, "utf8").catch(() => undefined)) === content) {
			continue;
		}
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, content);
	}
}

type DevApp = { url: string; folder: string };

/** The greeting's text, or undefined when the request fails (the dev server closed the connection). */
const greetingText = (
	request: APIRequestContext,
	baseURL: string | undefined,
) =>
	request.get(`${baseURL}${GREETING}`).then(
		(response) => response.text(),
		() => undefined,
	);

/** The greeting's status, or 0 when the request fails (the dev server closed the connection). */
const greetingStatus = (
	request: APIRequestContext,
	baseURL: string | undefined,
) =>
	request.get(`${baseURL}${GREETING}`).then(
		(response) => response.status(),
		() => 0,
	);

const test = base.extend<object, { devApp: DevApp }>({
	devApp: [
		// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from this pattern.
		async ({}, use, { parallelIndex }) => {
			if (existsSync(pluginsLocal)) {
				throw new Error(
					"plugins.local.ts exists in the host: move it aside, this test writes its own",
				);
			}
			// Inside the repository, so the packages resolve (the folder is git-ignored, under .dev/).
			const folder = join(repo, ".dev", "e2e-plugins", randomUUID());
			await writeFiles(
				folder,
				pluginFiles({
					heading: "Heading one",
					client: "Client one",
					greeting: "Greeting one",
				}),
			);
			await writeFile(
				pluginsLocal,
				`export default [{ path: ${JSON.stringify(folder)} }];\n`,
			);
			const env = appEnv(DEV_PORT + parallelIndex);
			const url = env.PUBLIC_URL!;
			const server = spawn(process.execPath, ["tests/e2e/dev-server.ts"], {
				cwd: repo,
				env: { ...process.env, ...env, PORT: String(DEV_PORT + parallelIndex) },
				stdio: "inherit",
			});
			const exited = once(server, "exit");
			try {
				// The first request compiles the application, so the wait is long.
				await expect
					.poll(
						() =>
							fetch(`${url}/readyz`).then(
								(response) => response.status,
								() => 0,
							),
						{ timeout: 240_000, intervals: [1_000] },
					)
					.toBe(200);
				// The first request of a module compiles it: warm the page and the route the tests read. Any answer will
				// do: the plugin is still disabled here, so the page answers 404 until the first test enables it.
				await expect
					.poll(
						() =>
							fetch(`${url}${ROUTE}`).then(
								(r) => r.status,
								() => 0,
							),
						{
							timeout: 240_000,
							intervals: [1_000],
						},
					)
					.not.toBe(0);
				await expect
					.poll(
						() =>
							fetch(`${url}${GREETING}`).then(
								(r) => r.status,
								() => 0,
							),
						{
							timeout: 240_000,
							intervals: [1_000],
						},
					)
					.not.toBe(0);
				await use({ url, folder });
			} finally {
				server.kill("SIGTERM");
				await exited;
				await rm(pluginsLocal, { force: true });
				await rm(folder, { recursive: true, force: true });
			}
		},
		{ scope: "worker", timeout: 360_000 },
	],
	baseURL: async ({ devApp }, use) => {
		await use(devApp.url);
	},
});

/*
 * The dev server compiles a module on its first request and reloads the page after each edit, which takes
 * several seconds on a busy runner: every assertion here waits longer than the default five seconds.
 */
const expect = playwrightExpect.configure({ timeout: 60_000 });

test.describe.configure({ mode: "serial" });
// The dev server compiles on demand and each edit waits for a rebuild and a reload: longer than the default.
test.setTimeout(120_000);

test.describe("development server hot reload", () => {
	test("a plugin folder outside the host is served by the development server", async ({
		page,
		request,
		baseURL,
		expectAccessible,
	}) => {
		// Plugins from a folder start disabled: an administrator enables this one (the built-in plugins start enabled).
		const email = `hot-reload-${randomUUID()}@example.org`;
		await upsertMockUser({
			name: "Hanna Hot Reload",
			email,
			groups: ["admin"],
		});
		await signInAs(page, email);
		// The first request compiles the page, and vite may then re-optimise its dependencies and reload the
		// page, which aborts a click made before it. Enabling is idempotent, so the whole step is retried.
		await playwrightExpect(async () => {
			await page.goto("/admin/plugins");
			const enable = page.getByRole("button", { name: "Enable Hot reload" });
			if (await enable.isVisible()) await enable.click();
			await playwrightExpect(
				page.getByRole("button", { name: "Disable Hot reload" }),
			).toBeVisible({ timeout: 15_000 });
		}).toPass({ timeout: 90_000, intervals: [1_000, 2_000, 5_000] });
		await page.goto(ROUTE);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			"Heading one",
		);
		await expect(page.getByText("Client one")).toBeVisible();
		await expect
			.poll(() => greetingText(request, baseURL), { timeout: 60_000 })
			.toBe("Greeting one");
		await expectAccessible();
	});

	test("a client edit reaches the open page by hot update, without a reload", async ({
		page,
		devApp,
	}) => {
		await page.goto(ROUTE);
		await expect(page.getByText("Client one")).toBeVisible();
		// The hot update needs the page's dev connection, which the page opens once it is hydrated.
		await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
		await page.evaluate(() => {
			(window as unknown as { marker: string }).marker = "kept";
		});
		await writeFiles(
			devApp.folder,
			pluginFiles({
				heading: "Heading one",
				client: "Client two",
				greeting: "Greeting one",
			}),
		);
		await expect(page.getByText("Client two")).toBeVisible({ timeout: 60_000 });
		expect(
			await page.evaluate(
				() => (window as unknown as { marker?: string }).marker,
			),
		).toBe("kept");
	});

	test("a message edit regenerates the modules and reloads the page with the new text", async ({
		page,
		devApp,
	}) => {
		await writeFiles(
			devApp.folder,
			pluginFiles({
				heading: "Heading two",
				client: "Client two",
				greeting: "Greeting one",
			}),
		);
		await page.goto(ROUTE);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			"Heading two",
			{ timeout: 60_000 },
		);
	});

	test("a server edit runs the plugin's setup again in the running app", async ({
		request,
		baseURL,
		devApp,
	}) => {
		await writeFiles(
			devApp.folder,
			pluginFiles({
				heading: "Heading two",
				client: "Client two",
				greeting: "Greeting two",
			}),
		);
		await expect
			.poll(() => greetingText(request, baseURL), { timeout: 60_000 })
			.toBe("Greeting two");
	});

	test("a failing setup keeps the plugin disabled until it is fixed", async ({
		request,
		baseURL,
		devApp,
	}) => {
		await writeFiles(
			devApp.folder,
			pluginFiles({
				heading: "Heading two",
				client: "Client two",
				greeting: "Greeting two",
				broken: true,
			}),
		);
		await expect
			.poll(() => greetingStatus(request, baseURL), { timeout: 60_000 })
			.toBe(404);
		await writeFiles(
			devApp.folder,
			pluginFiles({
				heading: "Heading two",
				client: "Client two",
				greeting: "Greeting three",
			}),
		);
		await expect
			.poll(() => greetingText(request, baseURL), { timeout: 60_000 })
			.toBe("Greeting three");
	});
});
