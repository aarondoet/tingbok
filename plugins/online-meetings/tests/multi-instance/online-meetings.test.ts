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
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import {
	mockUser,
	PUBLIC_URL,
	send,
	signIn,
} from "../../../../tests/multi-instance/session.ts";

/*
 * The name of a room is derived from a key that the first person who joins creates. Two people who join on two
 * instances at the same moment must still meet in one room.
 */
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
const instances = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

it("leads people on every instance into the same room, also when they are the first at once", async () => {
	const [first, second] = instances;
	const enabled = await fetch(
		`${first.url}/test/plugin-pages?active=builtin:meetings,tingbok:online-meetings`,
	);
	expect(enabled.status).toBe(200);
	await until(async () => {
		const response = await fetch(`${second.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:online-meetings");
	});

	const settings = {
		"tingbok:online-meetings": {
			provider: "jitsi",
			jitsiUrl: "https://meet.example.org",
		},
	};
	// raw-sql: a meeting type with a video server, and its meeting of today.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name, plugin_config)
		VALUES ('Board', 'bd', ${database.sql.json(settings)}) RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType(instances, typeId);
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id)
		VALUES (${`bd-${Temporal.Now.plainDateISO().toString()}`}, ${typeId})
		RETURNING id`;
	const path = `/api/v1/plugins/tingbok/online-meetings/join/${protocol!.id as string}`;

	const people = await Promise.all(
		instances.map(async (instance, index) => {
			const id = `joiner-${index}`;
			mockUser(mock, id, {
				name: `Joiner ${index}`,
				email: `${id}@example.org`,
				groups: ["admin"],
			});
			const address = `198.51.100.${50 + index}`;
			const cookies = await signIn(mock, id, instance, instance, address);
			return () => send(instance, path, { cookies, address });
		}),
	);
	const keys = () =>
		database.sql`SELECT * FROM "plugin_tingbok_online-meetings".room_key`;
	expect(await keys()).toHaveLength(0);

	const answers = await Promise.all(people.flatMap((go) => [go(), go()]));
	const rooms = new Set(answers.map(({ headers }) => headers.get("location")));
	expect(rooms.size).toBe(1);
	expect([...rooms][0]).toMatch(
		/^https:\/\/meet\.example\.org\/tingbok-[0-9a-f]{32}#/,
	);
	expect(await keys()).toHaveLength(1);
});
