import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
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
	type Jar,
	mockUser,
	PUBLIC_URL,
	send,
	signIn,
} from "../../../../tests/multi-instance/session.ts";
import type { ProtocolView } from "../../actions.ts";

/*
 * People ask for signatures, sign and download on two instances at the same moment. The protocol still waits once,
 * every role is signed once, and there is one signed copy.
 */
const PLUGINS = "builtin:people,builtin:motions,tingbok:signatures";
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

const NAMES = ["Ada Adler", "Ben Brandt", "Cleo Curie"];

/** Signs in again to confirm: starts on one instance and comes back to the other. */
async function confirm(id: string, cookies: Jar, address: string) {
	const started = await send(a, "/auth/confirm", {
		cookies,
		address,
		form: { redirect: "/settings" },
	});
	cookies.take(started);
	const authorize = new URL(started.headers.get("location")!);
	authorize.searchParams.set("mock_user", id);
	const back = new URL(
		(await fetch(authorize, { redirect: "manual" })).headers.get("location")!,
	);
	const done = await send(b, `${back.pathname}${back.search}`, {
		cookies,
		address,
	});
	cookies.take(done);
	expect(done.headers.get("location")).toBe("/settings");
}

it("collects each signature and makes the signed copy once, whichever instance does the work", async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:signatures");
	});
	const signers = await Promise.all(
		NAMES.map(async (name, index) => {
			const id = `signer-${index}`;
			const address = `198.51.100.${80 + index}`;
			mockUser(mock, id, {
				name,
				email: `${id}@example.org`,
				groups: ["admin"],
			});
			const cookies = await signIn(mock, id, a, b, address);
			const act = (plugin: string) =>
				pluginActions(plugin, { cookies, address });
			return { id, cookies, address, act };
		}),
	);
	const [ada, ben, cleo] = signers as [
		(typeof signers)[0],
		(typeof signers)[0],
		(typeof signers)[0],
	];
	const people = () =>
		database.sql<{ id: string; display_name: string }[]>`
			SELECT id, display_name FROM plugin_builtin_people.person WHERE user_id IS NOT NULL`;
	await until(async () => (await people()).length === NAMES.length);
	const persons = await people();
	const addGroup = async (handle: string, names: string[]) => {
		const { value } = await ada.act("builtin:people")<{
			value: { groupId: string };
		}>(a, "createGroup", { handle, displayName: handle });
		await ada.act("builtin:people")(b, "setGroupMembers", {
			groupId: value.groupId,
			members: names.map((name) => ({
				personId: persons.find(({ display_name }) => display_name === name)!.id,
			})),
		});
		return value.groupId;
	};
	const chairs = await addGroup("chairs", [NAMES[0]!, NAMES[1]!]);
	const writers = await addGroup("writers", [NAMES[2]!]);

	// The protocol is published before its type needs signatures, so somebody asks for them: here four times at once.
	const seeded = await fetch(`${a.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const { slug, protocolId, typeId } = (await seeded.json()) as Published & {
		typeId: string;
	};
	const sign = ada.act("tingbok:signatures");
	await expect(
		sign(b, "saveTypeSettings", {
			typeId,
			roles: [
				{ id: "chair", name: "Chair", groupId: chairs },
				{ id: "writer", name: "Writer", groupId: writers },
			],
			level: "simple",
			needsApproval: false,
			remindDays: 0,
		}),
	).resolves.toEqual({});
	const asked = await Promise.all(
		[a, b, a, b].map((instance) =>
			sign<{ done: boolean }>(instance, "ask", { protocolId }),
		),
	);
	expect(asked.some(({ done }) => done)).toBe(true);
	const requests = await database.sql`
		SELECT count(*)::int AS count FROM plugin_tingbok_signatures.request`;
	expect(requests).toEqual([{ count: 1 }]);
	const view = async (instance: Instance) =>
		(await sign<{ view: ProtocolView }>(instance, "panel", { protocolId }))
			.view;
	const { requestId, state } = await view(b);
	expect(state).toBe("open");

	// Two people sign for the same role, each on both instances.
	await Promise.all(
		signers.map(({ id, cookies, address }) => confirm(id, cookies, address)),
	);
	const tries = await Promise.all(
		[ada, ben].flatMap(({ act }) =>
			[a, b].map(
				async (instance) =>
					(
						await act("tingbok:signatures")<{ problem?: string }>(
							instance,
							"sign",
							{ requestId, roleId: "chair" },
						)
					).problem,
			),
		),
	);
	expect(tries.filter((problem) => problem === undefined)).toHaveLength(1);
	expect((await view(a)).state).toBe("open");
	await expect(
		cleo.act("tingbok:signatures")(b, "sign", { requestId, roleId: "writer" }),
	).resolves.toEqual({});
	expect((await view(a)).state).toBe("signed");

	// Everybody downloads at once, and gets the same bytes.
	const hashes = await Promise.all(
		[a, b, a, b].map(async (instance) => {
			const response = await fetch(
				`${instance.url}/api/v1/plugins/tingbok/signatures/protocols/${slug}/signed.pdf`,
				{ headers: { "x-forwarded-for": "198.51.100.99" } },
			);
			expect(response.status).toBe(200);
			return createHash("sha256")
				.update(new Uint8Array(await response.arrayBuffer()))
				.digest("hex");
		}),
	);
	expect(new Set(hashes).size).toBe(1);
	const signatures = await database.sql`
		SELECT role_id FROM plugin_tingbok_signatures.signature ORDER BY role_id`;
	expect(signatures.map((row) => row["role_id"])).toEqual(["chair", "writer"]);
});
