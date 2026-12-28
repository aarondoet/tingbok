import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterAll, expect, it } from "vitest";
import { startChatService } from "../../../../tests/helpers/chat-service.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	announceMeetingType,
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
 * Two instances share the events, the messages and their jobs. Each message still reaches the channel once, also when
 * somebody sends it again on both instances at the same moment, and what one instance stores the other one uses.
 */
const database = await useTestDatabase();
const chat = await startChatService();
afterAll(() => chat.close());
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
	CHAT_ALLOW_PRIVATE: "http://127.0.0.1",
})) as [Instance, Instance];

const texts = () => chat.posted.map(({ body }) => body["text"] as string);
/** Gives a second delivery the time to show up. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

it("sends each message once, whichever instance does the work", async () => {
	const enabled = await fetch(`${a.url}/test/plugin-pages?active=tingbok:chat`);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:chat");
	});
	mockUser(mock, "cleo", {
		name: "Cleo Chat",
		email: "cleo@example.org",
		groups: ["admin"],
	});
	const address = "198.51.100.61";
	const cookies = await signIn(mock, "cleo", a, b, address);
	const act = pluginActions("tingbok:chat", { cookies, address });

	// raw-sql: a meeting type with a protocol of today.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'bc') RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType([a, b], typeId);
	const slug = `bc-${Temporal.Now.plainDateISO().toString()}`;
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${slug}, ${typeId}) RETURNING id`;

	const saved = await act<{ problem?: string }>(a, "saveChannel", {
		name: "Team",
		kind: "slack",
		address: `${chat.url}/hook`,
		tag: "",
		locale: "en",
	});
	expect(saved.problem).toBeUndefined();
	const { channels } = await act<{ channels: { id: string }[] }>(b, "channels");
	const channel = channels[0]!.id;
	await expect(
		act(b, "saveTypeSettings", {
			typeId,
			channels: [{ channel, events: ["published"] }],
		}),
	).resolves.toEqual({ saved: true });

	// raw-sql: the events of six publications. The events the test route emits wake the dispatchers of both instances.
	const payload = { protocolId: protocol!.id as string, typeId };
	for (let count = 0; count < 6; count += 1) {
		await database.sql`
			INSERT INTO event_outbox (id, name, payload)
			VALUES (gen_random_uuid(), 'core:protocol.publish', ${database.sql.json(payload)})`;
	}
	for (const { url } of [a, b]) {
		await fetch(`${url}/test/outbox?op=register`);
		expect((await fetch(`${url}/test/outbox?op=emit&n=1`)).status).toBe(200);
	}
	await until(async () => texts().length >= 6);
	await settle();
	expect(texts()).toHaveLength(6);
	expect(new Set(texts()).size).toBe(1);
	expect(texts()[0]).toContain("The protocol has been published.");
	expect(texts()[0]).toContain(`${PUBLIC_URL}/protocols/${slug}`);

	// Two administrators send the same failed message again at once.
	const [failed] = await database.sql`
		UPDATE plugin_tingbok_chat.message SET state = 'failed', body = 'Once more', attempts = 9
		WHERE id = (SELECT min(id) FROM plugin_tingbok_chat.message) RETURNING id`;
	const answers = await Promise.all(
		[a, b].map((instance) =>
			act<{ queued: boolean }>(instance, "sendAgain", { id: failed!.id }),
		),
	);
	expect(answers.map(({ queued }) => queued).toSorted()).toEqual([false, true]);
	await until(async () => texts().includes("Once more"));
	await settle();
	expect(texts().filter((text) => text === "Once more")).toHaveLength(1);

	await act(a, "removeChannel", { id: channel });
	await expect(act(b, "typeSettings", { typeId })).resolves.toMatchObject({
		choices: [],
		channels: [],
	});
});
