/*
 * Search engines and sharing across instances (§10.9): a protocol's "Search engines" choice and the
 * site settings, saved on one instance, are effective on the other at its next request (the decision is
 * read from the database, the settings through a bus-invalidated cache).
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
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "./harness.ts";
import { jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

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

/** The action of the remote form that holds `field`, and the suffix SvelteKit gives its field names. */
function formOf(html: string, field: string) {
	const match = new RegExp(`name="(?:[a-z]:)?${field}(/[^"]+)"`).exec(html);
	if (!match) throw new Error(`no field ${field} in the page`);
	const start = html.lastIndexOf("<form", match.index);
	const tag = html.slice(start, html.indexOf(">", start));
	const action = /action="([^"]*)"/.exec(tag)?.[1]?.replaceAll("&amp;", "&");
	if (!action) throw new Error(`the form of ${field} has no action`);
	return { action, suffix: match[1]! };
}

const visitor = (instance: Instance, path: string) =>
	send(instance, path, { cookies: jar(), address: "198.51.100.30" });

it("a protocol's indexing choice and the site name saved on one instance are effective on the other", async () => {
	const suffix = randomUUID().slice(0, 6);
	const shortName = `s${suffix}`;
	const slug = `${shortName}-2027-03-01`;
	// raw-sql: a published protocol of an open type with its frozen public text, as publishing leaves it.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name, anonymous_read)
		VALUES (${`Open ${suffix}`}, ${shortName}, true) RETURNING id`;
	await announceMeetingType([first, second], type!.id as string);
	// raw-sql: see above.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown,
			published_markdown_public, starts_at_local)
		VALUES (${slug}, ${type!.id}, 'published', now(), now(), 'x',
			${"---\ntitle: Annual meeting\n---\n\n## Budget\n"}, '2027-03-01 19:00:00')
		RETURNING id`;
	const path = `/p/${shortName}/${slug}`;

	const admin = `seo-admin-${suffix}`;
	mockUser(mock, admin, {
		name: "Ada Admin",
		email: `${admin}@example.org`,
		groups: ["admin"],
	});
	const cookies = await signIn(mock, admin, first, first, "198.51.100.31");
	const address = "198.51.100.31";

	// Both instances index the page and list it in the sitemap.
	for (const instance of [first, second]) {
		const response = await visitor(instance, path);
		expect(response.status).toBe(200);
		expect(response.headers.get("x-robots-tag")).toBe("index, follow");
		expect(
			await (await visitor(instance, "/sitemaps/protocols-1.xml")).text(),
		).toContain(path);
	}

	// The choice is saved on the first instance and effective on the second at its next request.
	const protocolPage = await send(first, `/protocols/${slug}`, {
		cookies,
		address,
	});
	expect(protocolPage.status).toBe(200);
	const form = formOf(await protocolPage.text(), "protocolId");
	const saved = await send(first, `/protocols/${slug}${form.action}`, {
		cookies,
		address,
		form: {
			[`protocolId${form.suffix}`]: row!.id as string,
			[`indexing${form.suffix}`]: "noindex",
		},
	});
	expect(saved.status).toBeLessThan(400);
	await until(
		async () =>
			(await visitor(second, path)).headers.get("x-robots-tag") ===
			"noindex, nofollow",
		10_000,
	);
	expect(
		await (await visitor(second, "/sitemaps/protocols-1.xml")).text(),
	).not.toContain(path);
	expect((await visitor(first, path)).headers.get("x-robots-tag")).toBe(
		"noindex, nofollow",
	);

	// The site name saved on the first instance is in the head the second instance serves.
	const settings = await send(first, "/admin/seo", { cookies, address });
	expect(settings.status).toBe(200);
	const seo = formOf(await settings.text(), "siteName");
	const name = `Club ${suffix}`;
	const saveName = await send(first, `/admin/seo${seo.action}`, {
		cookies,
		address,
		form: {
			[`siteName${seo.suffix}`]: name,
			[`descriptionEn${seo.suffix}`]: "",
			[`descriptionDe${seo.suffix}`]: "",
			[`imageAltEn${seo.suffix}`]: "",
			[`imageAltDe${seo.suffix}`]: "",
		},
	});
	expect(saveName.status).toBeLessThan(400);
	await send(first, `/protocols/${slug}${form.action}`, {
		cookies,
		address,
		form: {
			[`protocolId${form.suffix}`]: row!.id as string,
			[`indexing${form.suffix}`]: "index",
		},
	});
	await until(async () => {
		const html = await (await visitor(second, path)).text();
		return html.includes(`content="${name}"`);
	}, 10_000);
});
