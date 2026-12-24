import { describe, expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The plugin enablement on two instances: a change made on one instance is
 * served by the other without a restart, a language pack enabled on one changes the texts and the
 * picker on the other, an older pack enabled again wins over a newer one, and disabling a pack keeps
 * a visitor's stored language and falls back to English. The first start of a fresh database enables
 * the built-in plugins and no third-party plugin: each third-party plugin stays disabled until an
 * administrator enables it.
 *
 * The test route sets the active plugins through the admin's own commands (`?active=`), answers
 * the active plugins and the available locales, and resolves a message key in a locale (`?text=`).
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

type State = {
	active: string[];
	locales: { locale: string; coverage: number }[];
};

/** The built-in plugins: enabled on the first start, and kept enabled by every test. */
const BUILT_IN = [
	"builtin:attendance",
	"builtin:calendar",
	"builtin:mail",
	"builtin:meetings",
	"builtin:motions",
	"builtin:people",
	"builtin:printer",
	"builtin:retention",
	"builtin:search",
	"builtin:todos",
];

/** The active plugins that are not built-in, in the order the instance reports them. */
function thirdParty(active: string[]): string[] {
	return active.filter((id) => !BUILT_IN.includes(id));
}

async function state(url: string): Promise<State> {
	const response = await fetch(`${url}/test/plugin-pages`);
	expect(response.status).toBe(200);
	return (await response.json()) as State;
}

/** Sets the active plugins on an instance through the admin commands (the test route). */
async function activate(url: string, ids: string[]): Promise<void> {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent([...BUILT_IN, ...ids].join(","))}`,
	);
	expect(response.status).toBe(200);
}

async function textOf(
	url: string,
	key: string,
	locale: string,
): Promise<string> {
	const query = `text=${encodeURIComponent(key)}&locale=${locale}`;
	const response = await fetch(`${url}/test/plugin-pages?${query}`);
	expect(response.status).toBe(200);
	return ((await response.json()) as { text: string }).text;
}

/** The `lang` a page is served in for a visitor whose language cookie is `locale`. */
async function pageLanguage(
	url: string,
	locale: string,
): Promise<string | undefined> {
	const response = await fetch(`${url}/login`, {
		headers: { cookie: `locale=${locale}` },
	});
	const html = await response.text();
	return /<html[^>]*\blang="([^"]+)"/.exec(html)?.[1];
}

const SAMPLE = "fixture:sample";
const PACK_A = "fixture:pack-a";
const PACK_B = "fixture:pack-b";
const LOGIN_BUTTON = "login_button";

describe("plugin enablement across two instances", () => {
	it("leaves every third-party plugin of a fresh database disabled, on both instances", async () => {
		// Only the bundled built-in plugins are enabled by the first start; one enablement each is recorded.
		const [epoch] = await database.sql<{ epoch: string }[]>`
			SELECT epoch FROM plugin_activation`;
		expect(Number(epoch!.epoch)).toBe(BUILT_IN.length);
		const [enabled] = await database.sql<{ n: number }[]>`
			SELECT count(*)::int AS n FROM audit_log WHERE action = 'core:plugin.enabled'`;
		expect(enabled!.n).toBe(BUILT_IN.length);
		for (const instance of [a!, b!]) {
			expect((await state(instance.url)).active.sort()).toEqual(
				[...BUILT_IN].sort(),
			);
		}
	});

	it("serves a change made on one instance on the other, without a restart", async () => {
		await activate(a!.url, [SAMPLE]);
		await expect
			.poll(async () => thirdParty((await state(b!.url)).active))
			.toEqual([SAMPLE]);
		await activate(a!.url, [SAMPLE, PACK_A]);
		await expect
			.poll(async () => thirdParty((await state(b!.url)).active).sort())
			.toEqual([PACK_A, SAMPLE].sort());
	});

	it("shows a language pack's texts and locales on the other instance, and falls back to English when it is disabled", async () => {
		// Enabled on A: B has the Swedish locale, and the pack's text.
		await expect
			.poll(async () =>
				(await state(b!.url)).locales.map(({ locale }) => locale),
			)
			.toContain("sv");
		const english = await textOf(b!.url, LOGIN_BUTTON, "en");
		expect(await textOf(b!.url, LOGIN_BUTTON, "sv")).toBe("Logga in a");

		// Disabled on A: B no longer offers Swedish, and the Swedish request gets the English text.
		await activate(a!.url, [SAMPLE]);
		await expect
			.poll(async () =>
				(await state(b!.url)).locales.map(({ locale }) => locale),
			)
			.not.toContain("sv");
		await expect.poll(() => textOf(b!.url, LOGIN_BUTTON, "sv")).toBe(english);
	});

	it("keeps a visitor's stored language when its pack is disabled, and serves English", async () => {
		await activate(a!.url, [SAMPLE, PACK_A]);
		await expect.poll(() => pageLanguage(b!.url, "sv")).toBe("sv");
		await activate(a!.url, [SAMPLE]);
		await expect.poll(() => pageLanguage(b!.url, "sv")).toBe("en");
	});

	it("makes an older pack win again when it is enabled again after a newer one", async () => {
		await activate(a!.url, [SAMPLE]);
		await activate(a!.url, [SAMPLE, PACK_A]);
		await activate(a!.url, [SAMPLE, PACK_A, PACK_B]);
		await expect
			.poll(() => textOf(b!.url, LOGIN_BUTTON, "sv"))
			.toBe("Logga in b");

		// A is disabled and enabled again: it is the most recently enabled pack now, so it wins.
		await activate(a!.url, [SAMPLE, PACK_B]);
		await activate(a!.url, [SAMPLE, PACK_B, PACK_A]);
		await expect
			.poll(() => textOf(b!.url, LOGIN_BUTTON, "sv"))
			.toBe("Logga in a");
	});
});
