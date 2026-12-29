import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
import {
	startPaperless,
	startWebdav,
} from "../../../../tests/helpers/archive-service.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	type Published,
	SEED_BODY,
} from "../../../../tests/helpers/publish-seed.ts";
import {
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import { pluginActions } from "../../../../tests/multi-instance/plugin-action.ts";
import {
	mockUser,
	PUBLIC_URL,
	signIn,
} from "../../../../tests/multi-instance/session.ts";

/*
 * Two instances share the events, the files and their jobs. Each protocol still arrives in each archive once, also
 * when several people send it on both instances at the same moment.
 */
const database = await useTestDatabase();
const dav = await startWebdav();
afterAll(() => dav.close());
const paperless = await startPaperless();
afterAll(() => paperless.close());
// The first question about a task comes after 30 seconds, the second one a minute later.
paperless.options.busy = 0;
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
	ARCHIVE_ALLOW_PRIVATE: "http://127.0.0.1",
})) as [Instance, Instance];

const count = (requests: string[], start: string) =>
	requests.filter((line) => line.startsWith(start)).length;
/** Gives a second delivery the time to show up. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

it("files a protocol once in each archive, whichever instance does the work", async () => {
	const plugins = "builtin:motions,tingbok:archive";
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(plugins)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:archive");
	});
	mockUser(mock, "ada", {
		name: "Ada Archive",
		email: "ada@example.org",
		groups: ["admin"],
	});
	const address = "198.51.100.71";
	const cookies = await signIn(mock, "ada", a, b, address);
	const act = pluginActions("tingbok:archive", { cookies, address });
	const target = {
		version: "public",
		correction: "keep",
		folder: "{year}",
		file: "{protocol}",
		tags: [],
		correspondent: "",
		documentType: "",
	};
	for (const [instance, more] of [
		[a, { name: "Cloud", kind: "webdav", address: dav.url, login: "archive" }],
		[
			b,
			{ name: "Papers", kind: "paperless", address: paperless.url, login: "" },
		],
	] as const) {
		await expect(
			act(instance, "saveTarget", { ...target, ...more, secret: "secret" }),
		).resolves.toEqual({});
	}
	const targets = await act<{ id: string }[]>(b, "targets");
	expect(targets).toHaveLength(2);

	const seeded = await fetch(`${a.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const { typeId, protocolId, slug } = (await seeded.json()) as Published & {
		typeId: string;
	};
	await expect(
		act(b, "saveTypeSettings", {
			typeId,
			targets: targets.map(({ id }) => ({ target: id, moment: "published" })),
		}),
	).resolves.toEqual({ saved: true, missing: 1 });

	// The button for earlier protocols, pressed four times, while the event of the publication arrives as well.
	const payload = { protocolId, typeId };
	for (let times = 0; times < 4; times += 1) {
		// raw-sql: the events the test route emits wake the dispatchers of both instances.
		await database.sql`
			INSERT INTO event_outbox (id, name, payload)
			VALUES (gen_random_uuid(), 'core:protocol.publish', ${database.sql.json(payload)})`;
	}
	await Promise.all([
		...[a, b, a, b].map((instance) => act(instance, "sendEarlier", { typeId })),
		...[a, b].map(async ({ url }) => {
			await fetch(`${url}/test/outbox?op=register`);
			await fetch(`${url}/test/outbox?op=emit&n=1`);
		}),
	]);
	const states = async () =>
		(
			await act<{ targets: { state?: string }[] }>(b, "panel", { protocolId })
		).targets.map(({ state }) => state);
	const arrived = async () =>
		(await states()).every((state) => state === "sent");
	await until(arrived, 60_000);
	await settle();
	expect([...dav.files.keys()]).toEqual([
		expect.stringMatching(new RegExp(`^/dav/\\d{4}/${slug}\\.pdf$`)),
	]);
	expect(count(dav.requests, "PUT")).toBe(1);
	expect(paperless.documents.size).toBe(1);
	expect(count(paperless.requests, "POST /api/documents/")).toBe(1);

	// Somebody deleted the file. Editors put it back, on both instances at once.
	dav.files.clear();
	await Promise.all(
		[a, b].map((instance) => act(instance, "send", { protocolId })),
	);
	await until(async () => dav.files.size === 1 && (await arrived()), 60_000);
	await settle();
	expect(count(dav.requests, "PUT")).toBe(2);
	expect(paperless.documents.size).toBe(1);
	expect(count(paperless.requests, "POST /api/documents/")).toBe(1);

	// The plain text of a file is a PDF, and the internal parts of the protocol stayed at home.
	const [file] = [...dav.files.values()];
	expect(file!.subarray(0, 5).toString()).toBe("%PDF-");
	const [stored] = [...paperless.documents.values()];
	expect(stored!.versions[0]!.content.equals(file!)).toBe(true);
}, 180_000);
