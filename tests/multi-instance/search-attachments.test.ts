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
import { type Instance, startInstances, until } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

/*
 * The text of attachments on two instances. `example:surface` reads plain text files; `builtin:search` is switched
 * on only after both instances started, and the plugin still reads files on either of them: what it registered at
 * the start (`ctx.plugins.extend`) is there on every instance, not only on the one that hears of the switch. Every
 * file is read once and found on both instances, by those who may download it.
 */
const FILES = 12;
const ADDRESS = "198.51.100.91";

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
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** Switches the plugins on through one instance and waits until both know. */
async function activate(...ids: string[]): Promise<void> {
	const response = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(ids.join(","))}`,
	);
	expect(response.status).toBe(200);
	for (const { url } of [a, b]) {
		await until(async () => {
			const state = (await (
				await fetch(`${url}/test/plugin-pages`)
			).json()) as {
				active: string[];
			};
			return ids.every((id) => state.active.includes(id));
		});
	}
}

const signedIn = (group: string) => {
	const id = `files-${randomUUID()}`;
	mockUser(mock, id, {
		name: group,
		email: `${id}@example.org`,
		groups: [group],
	});
	return signIn(mock, id, a, b, ADDRESS);
};

const found = async (instance: Instance, cookies: Jar, words: string) => {
	const page = await send(
		instance,
		`/x/builtin/search?q=${encodeURIComponent(words)}`,
		{ cookies, address: ADDRESS },
	);
	expect(page.status).toBe(200);
	return page.text();
};

it("reads every file once, on whichever instance, also when search is switched on later", async () => {
	await activate("example:surface");
	await activate("example:surface", "builtin:search");
	const group = `files-${randomUUID().slice(0, 8)}`;
	const created = await fetch(`${a.url}/test/editor-protocol?group=${group}`);
	const { id, slug } = (await created.json()) as { id: string; slug: string };
	const editor = await signedIn(group);

	for (let index = 0; index < FILES; index++) {
		const form = new FormData();
		form.set(
			"file",
			new File([`The turbine number${index} hums.`], `note-${index}.txt`, {
				type: "text/plain",
			}),
		);
		form.set("access", "internal");
		const answer = await fetch(
			`${(index % 2 === 0 ? a : b).url}/protocols/${slug}/attachments`,
			{
				method: "POST",
				headers: {
					accept: "application/json",
					cookie: editor.header(),
					origin: PUBLIC_URL,
					"x-forwarded-for": ADDRESS,
				},
				body: form,
			},
		);
		expect(answer.status, await answer.text()).toBe(201);
	}

	const texts = () => database.sql`
		SELECT text, failed FROM plugin_builtin_search.attachment_text
		WHERE protocol_id = ${id}`;
	await until(async () => (await texts()).length === FILES);
	expect((await texts()).some(({ failed }) => failed)).toBe(false);
	await until(async () => {
		const [row] = await database.sql`
			SELECT count(*)::int AS n FROM plugin_builtin_search.search_entry
			WHERE protocol_id = ${id} AND body LIKE '%turbine%'`;
		return row!.n === FILES;
	});
	for (const instance of [a, b]) {
		expect(await found(instance, editor, "number7")).toContain("note-7.txt");
	}
	// Everybody signed in reads the public part of the type, and finds nothing of an internal file.
	const stranger = await signedIn("others");
	expect(await found(a, stranger, "number7")).not.toContain("note-7.txt");
}, 180_000);
