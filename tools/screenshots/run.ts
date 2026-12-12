/**
 * `npm run screenshots [-- --page <id>[,<id>…]]`: regenerates the README screenshots in
 * docs/screenshots/ (WebP). It takes the development database server of `.env.development`
 * (`docker compose -f docker-compose.dev.yml up -d`), creates a scratch database of its own on it,
 * fills it with the demo seed, starts the mock sign-in provider and the built app against it, signs
 * in as the seeded administrator and shoots every page of the manifest (or the ones named by
 * `--page`). Everything it started is stopped and the scratch database dropped afterwards; the
 * development data is untouched. Run `npm run build` and the seed bundle first (the npm script does).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import postgres from "postgres";
import { Temporal } from "#lib/time/temporal.ts";
import { type DemoData, manifest, VIEWPORTS } from "./manifest.ts";
import { pngToWebp } from "./webp.ts";

/** Whitespace around a component's picture, in CSS pixels. */
const COMPONENT_MARGIN = 24;
const OUTPUT = resolve("docs/screenshots");
const APP_PORT = 4175;
const OIDC_PORT = 4176;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const OIDC_URL = `http://localhost:${OIDC_PORT}`;
const ADMIN_EMAIL = "admin@example.org";
const DATABASE = "tingbok_screenshots";

/** `--page a,b` (repeatable) as ids; undefined without the option. */
export function pagesOf(args: readonly string[]): string[] | undefined {
	const ids = args.flatMap((arg, i) =>
		arg === "--page" ? (args[i + 1] ?? "").split(",") : [],
	);
	return ids.length === 0 ? undefined : ids.filter(Boolean);
}

function required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set (see .env.development)`);
	return value;
}

async function waitFor(url: string, what: string, child: ChildProcess) {
	for (let i = 0; i < 300; i++) {
		if (child.exitCode !== null) throw new Error(`${what} exited early`);
		try {
			if ((await fetch(url)).ok) return;
		} catch {
			// not up yet
		}
		await new Promise((done) => setTimeout(done, 200));
	}
	throw new Error(`${what} did not start`);
}

const children: ChildProcess[] = [];
function start(command: string[], env: Record<string, string>): ChildProcess {
	const child = spawn(process.execPath, command, {
		stdio: ["ignore", "inherit", "inherit"],
		env: { ...process.env, ...env },
	});
	children.push(child);
	return child;
}

/** Stops what was started and waits until it has exited (the app holds database connections). */
async function stopChildren() {
	await Promise.all(
		children
			.filter((child) => child.exitCode === null)
			.map((child) => {
				const exited = new Promise((done) => child.once("exit", done));
				child.kill("SIGTERM");
				return exited;
			}),
	);
}

async function main() {
	const wanted = pagesOf(process.argv.slice(2));
	const pages = wanted
		? wanted.map((id) => {
				const page = manifest.find((entry) => entry.id === id);
				if (!page) {
					throw new Error(
						`Unknown page "${id}". Pages: ${manifest.map((entry) => entry.id).join(", ")}`,
					);
				}
				return page;
			})
		: manifest;

	const db = {
		DB_HOST: process.env.DB_HOST ?? "localhost",
		DB_PORT: process.env.DB_PORT ?? "5432",
		DB_USER: required("DB_USER"),
		DB_PASSWORD: required("DB_PASSWORD"),
		DB_NAME: DATABASE,
		DB_SSL: "off",
	};
	const admin = postgres({
		host: db.DB_HOST,
		port: Number(db.DB_PORT),
		user: db.DB_USER,
		password: db.DB_PASSWORD,
		database: required("DB_NAME"),
		max: 1,
		onnotice: () => {},
	});
	const drop = () =>
		// raw-sql: DDL; WITH (FORCE) ends the app's remaining connections.
		admin.unsafe(`DROP DATABASE IF EXISTS "${DATABASE}" WITH (FORCE)`);
	await drop();
	// raw-sql: DDL with a fixed name.
	await admin.unsafe(`CREATE DATABASE "${DATABASE}"`);

	try {
		const appEnv = {
			...db,
			PORT: String(APP_PORT),
			HOST: "127.0.0.1",
			PUBLIC_URL: APP_URL,
			SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
			OIDC_ISSUER: OIDC_URL,
			OIDC_CLIENT_ID: "tingbok-dev",
			OIDC_CLIENT_SECRET: "tingbok-dev-secret",
			OIDC_GROUPS_CLAIM: "groups",
			OIDC_ADMIN_GROUP: "admin",
			STORAGE_LOCAL_DIR: ".dev/screenshots-storage",
			LOG_LEVEL: "warn",
		};
		const seed = start([".dev/seed/seed.js"], { ...appEnv, LOG_LEVEL: "warn" });
		if ((await new Promise((done) => seed.once("exit", done))) !== 0) {
			throw new Error("Seeding failed");
		}
		const oidc = start(["tools/mock-oidc/src/cli.ts"], {
			MOCK_OIDC_PORT: String(OIDC_PORT),
			MOCK_OIDC_ISSUER: OIDC_URL,
		});
		await waitFor(`${OIDC_URL}/__mock/health`, "The mock provider", oidc);
		const app = start(["build/server.js"], appEnv);
		await waitFor(`${APP_URL}/readyz`, "The app", app);

		const own = postgres({
			host: db.DB_HOST,
			port: Number(db.DB_PORT),
			user: db.DB_USER,
			password: db.DB_PASSWORD,
			database: DATABASE,
			max: 1,
		});
		const types = await own`SELECT id, short_name FROM meeting_type`.finally(
			() => own.end(),
		);
		await addDemoPeople(db);
		const data: DemoData = {
			today: Temporal.Now.plainDateISO("UTC").toString(),
			typeId: (shortName) => {
				const row = types.find((type) => type.short_name === shortName);
				if (!row) throw new Error(`No demo meeting type ${shortName}`);
				return row.id as string;
			},
		};

		const browser = await chromium.launch();
		try {
			// One sign-in for every page (the sign-in is rate limited); each page reuses its session.
			const signedIn = await browser.newContext();
			await signIn(await signedIn.newPage());
			const session = await signedIn.storageState();
			await signedIn.close();
			await mkdir(OUTPUT, { recursive: true });
			for (const entry of pages) {
				const viewport = VIEWPORTS[entry.viewport];
				const context = await browser.newContext({
					storageState: session,
					viewport: { width: viewport.width, height: viewport.height },
					deviceScaleFactor: viewport.scale,
					colorScheme: entry.theme,
					locale: "en-GB",
					isMobile: entry.viewport === "phone",
					hasTouch: entry.viewport === "phone",
				});
				try {
					const page = await context.newPage();
					const response = await page.goto(`${APP_URL}${entry.path(data)}`);
					if (!response?.ok()) {
						throw new Error(`${entry.id}: HTTP ${response?.status()}`);
					}
					await page.waitForSelector("html[data-hydrated]");
					if (entry.ready) await page.locator(entry.ready).first().waitFor();
					await page.evaluate(() => document.fonts.ready);
					const alerts = await page.locator("[role=alert]").allInnerTexts();
					if (alerts.some((text) => text.trim())) {
						throw new Error(
							`${entry.id}: the page shows an alert: ${alerts.join("; ")}`,
						);
					}
					const png = entry.selector
						? await page.locator(entry.selector).first().screenshot()
						: await page.screenshot({
								fullPage: true,
								clip: entry.cropHeight
									? {
											x: 0,
											y: 0,
											width: viewport.width,
											height: entry.cropHeight,
										}
									: undefined,
							});
					// A component is framed by the page's own background, so it does not touch the edges.
					const margin = entry.selector
						? {
								size: COMPONENT_MARGIN * viewport.scale,
								color: await page.evaluate(
									() => getComputedStyle(document.body).backgroundColor,
								),
							}
						: undefined;
					const webp = await pngToWebp(browser, png, { margin });
					await writeFile(resolve(OUTPUT, `${entry.id}.webp`), webp);
					console.log(
						`${entry.id}: ${entry.theme}, ${entry.viewport}, ${(webp.length / 1024).toFixed(0)} KiB`,
					);
				} finally {
					await context.close();
				}
			}
		} finally {
			await browser.close();
		}
	} finally {
		await stopChildren();
		await drop();
		await admin.end();
	}
}

/**
 * Invented guests and contacts for the People page (the plugin keeps its own schema, which the demo
 * seed does not know). The members are the accounts that signed in, made by the plugin itself.
 */
async function addDemoPeople(db: Record<string, string>) {
	const sql = postgres({
		host: db.DB_HOST,
		port: Number(db.DB_PORT),
		user: db.DB_USER,
		password: db.DB_PASSWORD,
		database: DATABASE,
		max: 1,
	});
	try {
		const people = [
			["Greta Gast", "greta", "guest"],
			["Hannes Handwerk", "hannes", "contact"],
			["Ilse Ideenreich", "ilse", "guest"],
			["Jonas Jahn", "jonas", "contact"],
		] as const;
		for (const [name, handle, kind] of people) {
			// raw-sql: the demo people go into the plugin's own schema, which the app's query layer does not know.
			const [row] =
				await sql`INSERT INTO plugin_builtin_people.person (display_name, handle, kind, created_by) VALUES (${name}, ${handle}, ${kind}, 'demo') RETURNING id`;
			// raw-sql: as above, the claim of the handle.
			await sql`INSERT INTO plugin_builtin_people.handle_claim (handle, owner_kind, owner_id) VALUES (${handle}, 'person', ${row!.id})`;
		}
	} finally {
		await sql.end();
	}
}

/** Signs in as the seeded administrator through the mock provider's login page. */
async function signIn(page: import("@playwright/test").Page) {
	await page.goto(`${APP_URL}/login`);
	await page.getByRole("main").getByRole("button").click();
	await page
		.getByRole("listitem")
		.filter({ hasText: ADMIN_EMAIL })
		.getByRole("button")
		.click();
	await page.waitForURL(
		(url) => url.origin === APP_URL && url.pathname !== "/login",
	);
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.once(signal, () => {
			for (const child of children) child.kill("SIGTERM");
			process.exit(1);
		});
	}
}
