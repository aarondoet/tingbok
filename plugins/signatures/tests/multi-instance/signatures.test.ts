import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	type Published,
	SEED_BODY,
} from "../../../../tests/helpers/publish-seed.ts";
import { startTimestampServer } from "../../../../tests/helpers/timestamp-server.ts";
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
import { signWithCertificate } from "../../certificate-sign.ts";
import {
	makeAuthority,
	makeTimestampService,
	signaturesIn,
	verifySignature,
} from "../helpers/authority.ts";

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
const authority = makeAuthority();
const time = await startTimestampServer(makeTimestampService().answer);
afterAll(() => time.close());
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
	SIGNATURES_CA: authority.secret,
	SIGNATURES_TIMESTAMP_URL: time.url,
	SIGNATURES_ALLOW_PRIVATE: "http://127.0.0.1",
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

interface Signer {
	id: string;
	cookies: Jar;
	address: string;
	act: (plugin: string) => ReturnType<typeof pluginActions>;
}
let signers: Signer[];
let chairs: string;
let writers: string;
beforeAll(async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:signatures");
	});
	signers = await Promise.all(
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
	const [ada] = signers as [Signer];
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
	chairs = await addGroup("chairs", [NAMES[0]!, NAMES[1]!]);
	writers = await addGroup("writers", [NAMES[2]!]);
}, 120_000);

/** Publishes a protocol whose type then needs a chair and a writer to sign. */
async function seed(level: string) {
	const seeded = await fetch(`${a.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const found = (await seeded.json()) as Published & { typeId: string };
	await expect(
		signers[0]!.act("tingbok:signatures")(b, "saveTypeSettings", {
			typeId: found.typeId,
			roles: [
				{ id: "chair", name: "Chair", groupId: chairs },
				{ id: "writer", name: "Writer", groupId: writers },
			],
			level,
			needsApproval: false,
			remindDays: 0,
		}),
	).resolves.toEqual({});
	return found;
}

it("collects each signature and makes the signed copy once, whichever instance does the work", async () => {
	// The protocol is published before its type needs signatures, so somebody asks for them: here four times at once.
	const [ada, ben, cleo] = signers as [Signer, Signer, Signer];
	const { slug, protocolId } = await seed("simple");
	const sign = ada.act("tingbok:signatures");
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
		SELECT role_id FROM plugin_tingbok_signatures.signature
		WHERE request_id = ${requestId} ORDER BY role_id`;
	expect(signatures.map((row) => row["role_id"])).toEqual(["chair", "writer"]);
});

it("puts every signature with a certificate into one PDF, also when people sign at the same moment", async () => {
	vi.stubGlobal("isSecureContext", true);
	const [ada, ben, cleo] = signers as [Signer, Signer, Signer];
	const { slug, protocolId } = await seed("advanced");
	const read = ada.act("tingbok:signatures");
	expect(await read(b, "ask", { protocolId })).toEqual({ done: true });
	const view = async () =>
		(await read<{ view: ProtocolView }>(a, "panel", { protocolId })).view;
	const { requestId } = await view();
	await Promise.all(
		signers.map(({ id, cookies, address }) => confirm(id, cookies, address)),
	);
	/** The browser of somebody whose two calls go to different instances. */
	const sign = async (
		{ act }: Signer,
		roleId: string,
		[first, second]: [Instance, Instance],
	) => {
		const actions = {
			prepare: (input: object) =>
				act("tingbok:signatures")(first, "prepare", { ...input }),
			complete: (input: object) =>
				act("tingbok:signatures")(second, "complete", { ...input }),
		};
		return (await signWithCertificate(actions as never, { requestId, roleId }))
			.problem;
	};
	// Ada and Ben want the same role. Cleo signs for the other one at the same moment.
	const [one, other, writer] = await Promise.all([
		sign(ada, "chair", [a, b]),
		sign(ben, "chair", [b, a]),
		sign(cleo, "writer", [a, b]),
	]);
	expect([one, other].sort()).toEqual(["taken", undefined]);
	expect(writer).toBeUndefined();
	expect((await view()).state).toBe("signed");
	const copies = await Promise.all(
		[a, b].map(async (instance) => {
			const response = await fetch(
				`${instance.url}/api/v1/plugins/tingbok/signatures/protocols/${slug}/signed.pdf`,
				{ headers: { "x-forwarded-for": "198.51.100.99" } },
			);
			expect(response.status).toBe(200);
			return new Uint8Array(await response.arrayBuffer());
		}),
	);
	expect(Buffer.from(copies[0]!).equals(copies[1]!)).toBe(true);
	// Two people and the timestamp over all of it.
	const found = signaturesIn(copies[0]!);
	expect(found).toHaveLength(3);
	for (const signature of found.slice(0, 2)) {
		expect(verifySignature(signature, authority.root).valid).toBe(true);
	}
});
