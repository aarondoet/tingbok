import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances, until } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, signIn } from "./session.ts";

/*
 * `builtin:people` on two instances: the member of an account is made exactly once, however the
 * sign-in and the delivery of its event spread over the instances, and the registry is one for both.
 * A CSV list that is imported on both at once creates its people once.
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
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

const membersOf = async (name: string) =>
	database.sql.unsafe(
		`SELECT id, handle FROM plugin_builtin_people.person WHERE display_name = $1`,
		[name],
	);

describe("members of accounts on two instances", () => {
	it("makes one member per account when accounts sign in on both instances at once", async () => {
		const names = Array.from(
			{ length: 6 },
			(_, index) => `Mira Multi ${randomUUID().slice(0, 8)} ${index}`,
		);
		await Promise.all(
			names.map(async (name, index) => {
				const id = `mi-${randomUUID()}`;
				mockUser(mock, id, { name, email: `${id}@example.org` });
				// Even accounts start on A and finish on B, odd ones the other way round.
				await signIn(
					mock,
					id,
					index % 2 ? a : b,
					index % 2 ? b : a,
					`198.51.100.${20 + index}`,
				);
			}),
		);
		for (const name of names) {
			await until(async () => (await membersOf(name)).length > 0);
			expect(await membersOf(name)).toHaveLength(1);
		}
		const handles = await database.sql.unsafe(
			`SELECT handle, count(*)::int AS n FROM plugin_builtin_people.person WHERE handle IS NOT NULL GROUP BY handle HAVING count(*) > 1`,
		);
		expect(handles).toEqual([]);
	});
});

/** The address of the remote function `callPluginAction`, as the built client names it. */
function actionPath(): string {
	const folder = "build/client/_app/immutable/chunks";
	for (const name of readdirSync(folder)) {
		if (!name.endsWith(".js")) continue;
		const id = /[a-z0-9]+\/callPluginAction/.exec(
			readFileSync(join(folder, name), "utf8"),
		);
		if (id) return `/_app/remote/${id[0]}`;
	}
	throw new Error("The build has no callPluginAction");
}

/** Calls an action of `builtin:people` on an instance as the People page does. */
async function importOn(instance: Instance, cookies: Jar, text: string) {
	// The argument in devalue's format: a list of values that refer to each other by their index.
	const argument = JSON.stringify([
		{ plugin: 1, name: 2, input: 3 },
		"builtin:people",
		"importCsv",
		{ file: 4, text: 5 },
		"people",
		text,
	]);
	const response = await fetch(`${instance.url}${actionPath()}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: PUBLIC_URL,
			cookie: cookies.header(),
			"x-forwarded-for": "198.51.100.40",
		},
		body: JSON.stringify({
			payload: Buffer.from(argument).toString("base64url"),
			refreshes: [],
		}),
	});
	return { status: response.status, body: await response.text() };
}

describe("importing a CSV list on two instances", () => {
	it("creates each person once, with a list as large as the page accepts", async () => {
		const id = `mi-csv-${randomUUID()}`;
		mockUser(mock, id, {
			name: "Cora Csv",
			email: `${id}@example.org`,
			groups: ["admin"],
		});
		const cookies = await signIn(mock, id, a, b, "198.51.100.40");
		const mark = randomUUID().slice(0, 8);
		const lines = Array.from(
			{ length: 2000 },
			(_, index) =>
				`"Listed ${mark} ${index}","${mark}-${index}@example.org","${"n".repeat(76)}"`,
		);
		const text = ["name,email,note", ...lines].join("\n");
		// Close to the limit of 256 KiB, so the request also fits the default size limit of the server.
		expect(text.length).toBeGreaterThan(250 * 1024);
		expect(text.length).toBeLessThanOrEqual(256 * 1024);

		const answers = await Promise.all([
			importOn(a, cookies, text),
			importOn(b, cookies, text),
		]);
		expect(answers.map(({ status }) => status)).toEqual([200, 200]);
		const [count] = await database.sql.unsafe(
			`SELECT count(*)::int AS people, count(DISTINCT email)::int AS emails
			FROM plugin_builtin_people.person WHERE display_name LIKE $1`,
			[`Listed ${mark} %`],
		);
		expect(count).toEqual({ people: 2000, emails: 2000 });
	}, 60_000);
});
