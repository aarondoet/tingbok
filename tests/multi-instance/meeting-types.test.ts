/*
 * The meeting type admin across instances: a settings change made on one instance is shown by the
 * other, and an access-list change takes effect on both at once (the permission cache of every
 * instance drops its access lists when the change commits).
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [first, second] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** A remote form on a page as the page renders it: its action and the suffix SvelteKit gives its fields. */
type Form = { action: string; suffix: string };

/**
 * The remote form that holds the `occurrence`th field named `field` (the settings form has the first
 * `id`, the access lists the second). Field names carry the form's id after the path (`name/<id>`),
 * so the suffix is read from the rendered name, and the action from the form's start tag.
 */
function formOf(html: string, field: string, occurrence: number): Form {
	const names = [...html.matchAll(new RegExp(`name="${field}(/[^"]+)"`, "g"))];
	const match = names[occurrence];
	if (!match) throw new Error(`no field ${field} in the page`);
	const start = html.lastIndexOf("<form", match.index);
	const tag = html.slice(start, html.indexOf(">", start));
	const action = /action="([^"]*)"/.exec(tag)?.[1]?.replaceAll("&amp;", "&");
	if (!action) throw new Error(`the form of ${field} has no action`);
	return { action, suffix: match[1]! };
}

/** Fetches `path` on `instance` as a signed-in visitor; the body as text. */
async function page(
	instance: Instance,
	path: string,
	cookies: Jar,
	address: string,
) {
	const response = await send(instance, path, { cookies, address });
	return { status: response.status, html: await response.text() };
}

it("a settings change made on one instance is shown by the other, and an access change takes effect on both", async () => {
	const suffix = randomUUID().slice(0, 6);
	const admin = `admin-${suffix}`;
	const chair = `chair-${suffix}`;
	mockUser(mock, admin, {
		name: "Ada Admin",
		email: `${admin}@example.org`,
		groups: ["admin"],
	});
	mockUser(mock, chair, {
		name: "Cleo Chair",
		email: `${chair}@example.org`,
		groups: ["chair"],
	});
	const adminCookies = await signIn(mock, admin, first, first, "198.51.100.11");
	const chairCookies = await signIn(
		mock,
		chair,
		second,
		second,
		"198.51.100.12",
	);

	// The type is created on the first instance; its settings page shows the form's names.
	const created = await page(
		first,
		"/meeting-types/new",
		adminCookies,
		"198.51.100.11",
	);
	expect(created.status).toBe(200);
	const create = formOf(created.html, "name", 0);
	const shortName = `mi${suffix}`;
	const createResponse = await send(
		first,
		`/meeting-types/new${create.action}`,
		{
			cookies: adminCookies,
			address: "198.51.100.11",
			form: {
				[`name${create.suffix}`]: `Instances ${suffix}`,
				[`shortName${create.suffix}`]: shortName,
			},
		},
	);
	const location = createResponse.headers.get("location")!;
	expect(location).toMatch(/^\/meeting-types\/[0-9a-f-]{36}$/);
	const path = location;

	// A change of the name on the first instance is shown by the second.
	const settings = await page(first, path, adminCookies, "198.51.100.11");
	const save = formOf(settings.html, "name", 0);
	const renamed = `Renamed ${suffix}`;
	const saved = await send(first, `${path}${save.action}`, {
		cookies: adminCookies,
		address: "198.51.100.11",
		form: {
			[`id${save.suffix}`]: path.split("/").pop()!,
			[`name${save.suffix}`]: renamed,
			[`shortName${save.suffix}`]: shortName,
			[`indexing${save.suffix}`]: "inherit",
		},
	});
	expect(await saved.text()).toContain("saved");
	const seen = await page(second, path, adminCookies, "198.51.100.11");
	expect(seen.html).toContain(renamed);

	// The chair may not manage the type until the access list names the chair: the second instance
	// refuses it, then shows it once the first instance grants it, and refuses it again once the
	// first instance takes the chair away.
	const access = (lists: string) => async () => {
		const current = await page(first, path, adminCookies, "198.51.100.11");
		// The forms with an `id` are the settings, the rules and then the access lists.
		const form = formOf(current.html, "id", 2);
		await send(first, `${path}${form.action}`, {
			cookies: adminCookies,
			address: "198.51.100.11",
			form: {
				[`id${form.suffix}`]: path.split("/").pop()!,
				[`access.manage[]${form.suffix}`]: lists,
			},
		});
	};
	expect((await page(second, path, chairCookies, "198.51.100.12")).status).toBe(
		403,
	);
	await access("chair")();
	expect((await page(second, path, chairCookies, "198.51.100.12")).status).toBe(
		200,
	);
	await access("board")();
	expect((await page(second, path, chairCookies, "198.51.100.12")).status).toBe(
		403,
	);
});
