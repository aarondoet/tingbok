import type { PluginExports, PluginId, Storage } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	FakeClock,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { PDF } from "@libpdf/core";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as pkijs from "pkijs";
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { minutesPlugins } from "../../tests/helpers/minutes.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import { startTimestampServer } from "../../tests/helpers/timestamp-server.ts";
import type { declared } from "./actions.ts";
import { signWithCertificate } from "./certificate-sign.ts";
import manifest from "./manifest.ts";
import { attempt, request, signature, typeSettings } from "./schema.ts";
import server from "./server.ts";
import {
	makeAuthority,
	makeTimestampService,
	signaturesIn,
	verifySignature,
	verifyTimestamp,
} from "./tests/helpers/authority.ts";
import { pdfOf } from "./tests/helpers/pdf.ts";
import type { Role, Version } from "./types.ts";

/*
 * Signatures with certificates. OpenSSL makes the authority and the timestamps, and judges the results, so the time is
 * the real one here.
 */
const ID = "tingbok:signatures" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const SYSTEM: ActorRef = { kind: "system" };
const user = (id: string): ActorRef => ({ kind: "user", id });
const ADMIN = user("admin");
const ADA = user("ada");
const BEN = user("ben");

const { env } = await useTestDatabase();
useLocale("en");
// The browser's half runs here as well.
vi.stubGlobal("isSecureContext", true);
afterAll(() => vi.unstubAllGlobals());

const authority = makeAuthority();
const service = makeTimestampService({
	// Nothing answers there.
	extensions: "crlDistributionPoints=URI:http://127.0.0.1:1/list.crl",
});
const time = await startTimestampServer(service.answer);
afterAll(() => time.close());
const READY = {
	SIGNATURES_CA: authority.secret,
	SIGNATURES_TIMESTAMP_URL: time.url,
};

const clock = new FakeClock(Temporal.Now.instant().toString());
const protocols: TestProtocol[] = [];
const USERS = ["admin", "ada", "ben"];
let storage: Storage;
/** An app whose operator set these variables. */
async function appWith(values: Record<string, string>): Promise<TestHost> {
	const plugin: TestPlugin = {
		manifest,
		server: {
			...server,
			setup(ctx: Parameters<typeof server.setup>[0]) {
				storage ??= ctx.storage;
				return server.setup(
					Object.create(ctx, {
						env: { value: values },
						// Every app uses the same storage.
						storage: { value: storage },
					}),
				);
			},
		} as never,
		migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
	};
	const app = await createTestHost({
		plugins: [
			...minutesPlugins.filter(({ manifest: { id } }) => id === PEOPLE),
			plugin,
		],
		database: databaseFromEnv(env),
		baseUrl: "https://t.example.org",
		timeZone: "Europe/Berlin",
		clock,
		protocols,
		protocolAccess: { internal: USERS, edit: ["admin"] },
		types: [{ id: "board", name: "Board" }],
		users: USERS.map((id) => ({
			id,
			name: id,
			email: `${id}@example.org`,
			locale: "en",
		})),
	});
	expect([...app.failures]).toEqual([]);
	return app;
}
const host = await appWith(READY);
afterAll(() => host.close());

const people = <T>(
	fn: (exports: PluginExports["builtin:people"]) => Promise<T>,
) =>
	host.as(SYSTEM, () =>
		fn(host.exportsOf(PEOPLE) as PluginExports["builtin:people"]),
	);
async function role(name: string, displayName: string, userId: string) {
	return people(async (directory) => {
		const { personId } = await directory.createPerson({
			displayName,
			kind: "contact",
		});
		await directory.linkPerson(personId, userId);
		const { groupId } = await directory.createGroup({
			handle: `${userId}s`,
			displayName: `${userId}s`,
		});
		await directory.setMembers(groupId, [{ personId }]);
		return { personId, role: { id: userId, name, groupId } satisfies Role };
	});
}
const { role: CHAIR, personId: ada } = await role("Chair", "Ada Ädler", "ada");
const { role: WRITER } = await role("Minute taker", "Ben Брандт", "ben");
/** Two roles that the same person can sign for. */
const DEPUTY: Role = { ...CHAIR, id: "deputy", name: "Deputy" };

type Answer = {
	problem?: string;
	attempt?: { id: string; toSign: string[] };
	certificates?: object;
};
const call = async (
	actor: ActorRef,
	name: keyof typeof declared,
	input: Record<string, unknown>,
	on = host,
): Promise<Answer> =>
	(await on.as(actor, () =>
		on.db(ID).transaction(async (tx) =>
			on.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as Answer;
async function settle() {
	for (let round = 0; round < 5; round += 1) await host.deliverEvents();
}
const saveRoles = async (
	roles: Role[],
	{ level = "advanced", on = host } = {},
) => {
	const answer = await call(
		ADMIN,
		"saveTypeSettings",
		{ typeId: "board", roles, level, needsApproval: false, remindDays: 0 },
		on,
	);
	await settle();
	return answer;
};

type Protocol = TestProtocol & { slug: string };
const tell = async (point: string, payload: object) => {
	await host
		.db(ID)
		.transaction((tx) =>
			host.hooks.run(point as never, payload as never, { tx } as never),
		);
	await settle();
};
async function published({ internal = false } = {}): Promise<Protocol> {
	const found: Protocol = {
		id: randomUUID(),
		slug: `board-${randomUUID().slice(0, 8)}`,
		typeId: "board",
		date: "2027-03-15",
		publicText: "Public",
		internalText: internal ? "Public and internal" : "Public",
		publishedAt: Temporal.Now.instant().toString(),
		pdfs: {
			public: await pdfOf("Public"),
			...(internal ? { internal: await pdfOf("All") } : {}),
		},
	};
	protocols.push(found);
	await tell("protocol.publish", { protocolId: found.id, typeId: "board" });
	return found;
}
const rowOf = async ({ id }: Protocol) =>
	(
		await host.db(ID).select().from(request).where(eq(request.protocolId, id))
	)[0]!;

/** What the browser of somebody does to sign, with something else that happens before it sends its signatures. */
async function sign(
	actor: ActorRef,
	found: Protocol,
	{ id: roleId }: Role,
	{
		before,
		on = host,
	}: { before?: () => Promise<unknown>; on?: TestHost } = {},
) {
	on.confirmIdentity(actor.id!);
	const { id: requestId } = await rowOf(found);
	const answer = await signWithCertificate(
		{
			prepare: (input: Record<string, unknown>) =>
				call(actor, "prepare", input, on),
			complete: async (input: Record<string, unknown>) => {
				const run = before;
				before = undefined;
				await run?.();
				return call(actor, "complete", input, on);
			},
		} as never,
		{ requestId, roleId },
	);
	await settle();
	return answer;
}
const download = (found: Protocol, version: Version = "public") =>
	host.as(ADA, () =>
		host
			.db(ID)
			.transaction((tx) =>
				(
					host.surfaces(ID).routes[0]!.route.handler as (
						input: unknown,
						context: unknown,
					) => Promise<Response>
				)(
					{ version },
					{ db: tx, actor: ADA, params: { slug: found.slug }, locale: "en" },
				),
			),
	);
const copyOf = async (found: Protocol, version?: Version) =>
	new Uint8Array(await (await download(found, version)).arrayBuffer());
const root = (on = host): Promise<Response> =>
	(
		on.surfaces(ID).routes[1]!.route.handler as (
			input: unknown,
			context: unknown,
		) => Promise<Response>
	)({}, { locale: "en" });
const files = async (found: Protocol) =>
	(await storage.list({ prefix: `copies/${(await rowOf(found)).id}/` })).map(
		({ key }) => key,
	);
const signed = async (found: Protocol) =>
	(
		await host
			.db(ID)
			.select()
			.from(signature)
			.where(eq(signature.requestId, (await rowOf(found)).id))
	)
		.map(({ roleId }) => roleId)
		.sort();
const logged = (on = host) =>
	on.logs
		.filter(({ level }) => level === "error")
		.map(({ message, details }) => `${message} ${JSON.stringify(details)}`)
		.join("\n");

beforeEach(async () => {
	clock.set(Temporal.Now.instant());
	protocols.length = 0;
	await host.db(ID).delete(request);
	await host.db(ID).delete(typeSettings);
	await settle();
	expect(await saveRoles([CHAIR, WRITER])).toEqual({});
});
afterEach(() => time.onRequest());

describe("signatures with certificates", () => {
	it("are in both versions of the signed PDF, with their timestamps", async () => {
		const found = await published({ internal: true });
		expect(await sign(ADA, found, CHAIR)).toEqual({});
		expect(await signed(found)).toEqual(["ada"]);
		expect((await download(found)).status).toBe(404);
		expect(await sign(BEN, found, WRITER)).toEqual({});

		for (const version of ["public", "internal"] as const) {
			const copy = await copyOf(found, version);
			const original = found.pdfs![version]!;
			expect(
				Buffer.from(copy.subarray(0, original.length)).equals(original),
			).toBe(true);
			const [first, second, seal] = signaturesIn(copy);
			for (const given of [first!, second!]) {
				expect(verifySignature(given, authority.root)).toMatchObject({
					valid: true,
				});
			}
			expect(verifyTimestamp(seal!.cms, seal!.covered, service)).toBe(true);
			const form = (await PDF.load(copy)).getForm()!;
			expect(form.getTextField("role-ada")!.getValue()).toMatch(/^Ada Ädler, /);
			expect(form.getTextField("role-ben")!.getValue()).toMatch(
				/^Ben Брандт, /,
			);
			const { certificates } = new pkijs.SignedData({
				schema: pkijs.ContentInfo.fromBER(new Uint8Array(first!.cms)).content,
			});
			expect(certificates).toHaveLength(3);
		}
		// A revocation list that is missing does not matter.
		expect(host.logs.map(({ message }) => message)).toContain(
			"A revocation list could not be fetched for a signed PDF",
		);
		// The key of the authority is in no log.
		expect(JSON.stringify(host.logs)).not.toContain(
			authority.key.split("\n")[1],
		);
		// The copies with fewer signatures are gone, and so is what the browsers were asked to sign.
		expect(await files(found)).toHaveLength(2);
		expect(await host.db(ID).select().from(attempt)).toEqual([]);
	});

	it("can be checked with the root certificate", async () => {
		const answer = await root();
		expect(answer.headers.get("content-disposition")).toContain("root.pem");
		expect((await answer.text()).trim()).toBe(authority.root.trim());
	});

	it("begin again when somebody else signed in the meantime", async () => {
		const found = await published();
		const other = () => sign(BEN, found, WRITER);
		expect(await sign(ADA, found, CHAIR, { before: other })).toEqual({});
		expect(await signed(found)).toEqual(["ada", "ben"]);
		expect(signaturesIn(await copyOf(found))).toHaveLength(3);
	});

	it("are given once, when others are faster while the timestamp service is asked", async () => {
		const found = await published();
		// Ben signs while Ada waits for her timestamp, so her signature is about an old file.
		let isFirst = true;
		time.onRequest(async () => {
			if (!isFirst) return;
			isFirst = false;
			expect(await sign(BEN, found, WRITER)).toEqual({});
		});
		expect(await sign(ADA, found, CHAIR)).toEqual({});
		expect(await signed(found)).toEqual(["ada", "ben"]);
		expect(signaturesIn(await copyOf(found))).toHaveLength(3);
	});

	it("are about the roles as they are now", async () => {
		const found = await published();
		const before = async () => {
			expect(await saveRoles([CHAIR])).toEqual({});
		};
		expect(await sign(ADA, found, CHAIR, { before })).toEqual({});
		const form = (await PDF.load(await copyOf(found))).getForm()!;
		expect(form.getTextField("role-ben")).toBeUndefined();
	});

	it("are not given for a protocol that is withdrawn in the meantime", async () => {
		const withdraw = async (found: Protocol) => {
			delete found.publishedAt;
			await tell("protocol.unpublish", {
				protocolId: found.id,
				typeId: "board",
			});
		};
		const gone = { problem: "gone" };
		const first = await published();
		const before = () => withdraw(first);
		expect(await sign(ADA, first, CHAIR, { before })).toEqual(gone);
		// The same while the timestamp service is asked.
		const second = await published();
		time.onRequest(() => withdraw(second));
		expect(await sign(ADA, second, CHAIR)).toEqual(gone);
	});

	it("are not given for a role twice, or by the same person twice", async () => {
		await saveRoles([CHAIR, DEPUTY]);
		const found = await published();
		const before = () => sign(ADA, found, CHAIR);
		expect(await sign(ADA, found, CHAIR, { before })).toEqual({
			problem: "taken",
		});
		expect(await sign(ADA, found, DEPUTY)).toEqual({ problem: "twice" });
	});

	it("need another way to sign than simple ones", async () => {
		const found = await published();
		const { id: requestId } = await rowOf(found);
		host.confirmIdentity("ada");
		expect(await call(ADA, "sign", { requestId, roleId: CHAIR.id })).toEqual({
			problem: "level",
		});
		// Nobody has signed yet, so the protocol follows the new level.
		await saveRoles([CHAIR], { level: "simple" });
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "level" });
	});

	it("need a key of the right kind, and the signature of that key", async () => {
		const found = await published();
		const { id: requestId } = await rowOf(found);
		const input = { requestId, roleId: CHAIR.id };
		host.confirmIdentity("ada");
		await expect(
			call(ADA, "prepare", { ...input, publicKey: "AAAA" }),
		).rejects.toThrow("Action refused");
		const { publicKey } = await crypto.subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			true,
			["sign", "verify"],
		);
		const spki = await crypto.subtle.exportKey("spki", publicKey);
		const { attempt: made } = await call(ADA, "prepare", {
			...input,
			publicKey: Buffer.from(spki).toString("base64"),
		});
		const complete = (actor: ActorRef, signatures: string[]) =>
			call(actor, "complete", { attemptId: made!.id, signatures });
		const wrong = Buffer.alloc(64, 1).toString("base64");
		for (const signatures of [[wrong], []]) {
			expect(await complete(ADA, signatures)).toEqual({ problem: "moved" });
		}
		// It is Ada's, and only for some minutes.
		host.confirmIdentity("ben");
		expect(await complete(BEN, [wrong])).toEqual({ problem: "moved" });
		expect(await complete({ kind: "token", id: "t" }, [wrong])).toEqual({
			problem: "moved",
		});
		await host
			.db(ID)
			.update(attempt)
			.set({ at: Temporal.Now.instant().subtract({ minutes: 5 }).toString() });
		expect(await complete(ADA, [wrong])).toEqual({ problem: "moved" });
		expect(await signed(found)).toEqual([]);
	});

	it("need a fresh sign-in until the end", async () => {
		const found = await published();
		const before = async () => {
			clock.advance({ minutes: 6 });
		};
		expect(await sign(ADA, found, CHAIR, { before })).toEqual({
			problem: "confirm",
		});
	});

	it("need the timestamp service", async () => {
		const found = await published();
		time.onRequest(async () => {
			throw new Error("down");
		});
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "service" });
		expect(await signed(found)).toEqual([]);
		expect(logged()).toContain("The timestamp service failed");
		time.onRequest();
		expect(await sign(ADA, found, CHAIR)).toEqual({});
	});

	it("are not shown when their data is deleted at this moment", async () => {
		await saveRoles([CHAIR], { level: "simple" });
		const found = await published();
		const { id: requestId } = await rowOf(found);
		host.confirmIdentity("ada");
		expect(await call(ADA, "sign", { requestId, roleId: CHAIR.id })).toEqual(
			{},
		);
		// The download finds the request, then waits for the lock until the request is gone.
		const waiting = await host.admin.begin(async (sql) => {
			// raw-sql: a deletion held open outside the plugin's own small pool.
			await sql`DELETE FROM ${sql("plugin_tingbok_signatures")}.request WHERE id = ${requestId}`;
			const answer = download(found);
			await vi.waitFor(async () => {
				// raw-sql: whether somebody waits for a lock in this database.
				const [row] =
					await sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
				expect(row!["count"]).toBeGreaterThan(0);
			});
			return { answer };
		});
		expect((await waiting.answer).status).toBe(404);
	});

	it("show nothing that is missing in the storage", async () => {
		await saveRoles([CHAIR]);
		const found = await published();
		expect(await sign(ADA, found, CHAIR)).toEqual({});
		for (const key of await files(found)) await storage.delete(key);
		expect((await download(found)).status).toBe(409);

		const next = await published();
		const before = async () => {
			for (const key of await files(next)) await storage.delete(key);
		};
		await expect(sign(ADA, next, CHAIR, { before })).rejects.toThrow("missing");
	});
});

describe("the name in a PDF signed with certificates", () => {
	const forget = async () => {
		const answers = (await host.hooks.run(
			"builtin:people/person.before-forget" as never,
			{ personId: ada } as never,
		)) as unknown as ({ reason: () => string } | undefined)[];
		await tell("builtin:people/person.forgotten", { personId: ada });
		return answers.flatMap((found) => (found ? [found.reason()] : []));
	};

	it("stays while the signature is in force, and is gone everywhere else", async () => {
		await saveRoles([CHAIR]);
		const found = await published();
		await sign(ADA, found, CHAIR);
		const copy = await copyOf(found);
		expect(await forget()).toEqual([
			expect.stringContaining("The signed PDF keeps the name"),
		]);
		expect(Buffer.from(await copyOf(found)).equals(copy)).toBe(true);
		const [given] = await host.db(ID).select().from(signature);
		expect(given).toMatchObject({ name: null });
	});

	it("is deleted with the PDF once the signature is void", async () => {
		const found = await published();
		await sign(ADA, found, CHAIR);
		delete found.publishedAt;
		await tell("protocol.unpublish", { protocolId: found.id, typeId: "board" });
		expect(await files(found)).not.toEqual([]);
		expect(await forget()).toEqual([]);
		expect(await files(found)).toEqual([]);
	});
});

describe("an operator", () => {
	const stateOn = async (on: TestHost) =>
		(await call(ADMIN, "typeSettings", { typeId: "board" }, on)).certificates;
	/** Runs a second app on the same database, whose operator set these variables. */
	async function withApp(
		values: Record<string, string>,
		run: (app: TestHost) => Promise<void>,
	) {
		const app = await appWith(values);
		try {
			await run(app);
		} finally {
			await app.close();
		}
	}

	it("sees until when the certificates are valid", async () => {
		const until = Temporal.Now.zonedDateTimeISO("UTC")
			.toPlainDate()
			.add({ days: 30 });
		expect(await stateOn(host)).toEqual({
			state: "ready",
			until: until.toString(),
		});
	});

	it("has to set up the certificates and the timestamps first", async () => {
		const { SIGNATURES_CA, SIGNATURES_TIMESTAMP_URL } = READY;
		const found = await published();
		await withApp({ SIGNATURES_CA }, async (app) => {
			expect(await stateOn(app)).toEqual({ state: "missing" });
		});
		await withApp({ SIGNATURES_TIMESTAMP_URL }, async (app) => {
			expect(await stateOn(app)).toEqual({ state: "missing" });
			expect((await root(app)).status).toBe(404);
			// The meeting type has the level already, so its other settings can be changed.
			expect(await saveRoles([CHAIR], { on: app })).toEqual({});
			expect(await sign(ADA, found, CHAIR, { on: app })).toEqual({
				problem: "setup",
			});
			// It cannot be chosen anew.
			await saveRoles([CHAIR], { on: app, level: "simple" });
			expect(await saveRoles([CHAIR], { on: app })).toEqual({
				problem: "level",
			});
		});
	});

	it("learns from the log why a secret cannot be used, and nothing leaks", async () => {
		const values = { ...READY, SIGNATURES_CA: authority.key + authority.root };
		await withApp(values, async (app) => {
			expect(await stateOn(app)).toEqual({ state: "broken" });
			expect(logged(app)).toContain("does not belong to the private key");
			expect(logged(app)).not.toContain(authority.key.split("\n")[1]);
		});
	});

	it("has to replace certificates that expire", async () => {
		const { secret } = makeAuthority({ days: 0 });
		await withApp({ ...READY, SIGNATURES_CA: secret }, async (app) => {
			expect(await stateOn(app)).toMatchObject({ state: "expired" });
		});
	});

	it("can replace them while somebody signs", async () => {
		const found = await published();
		const { secret, root: newRoot } = makeAuthority();
		await withApp({ ...READY, SIGNATURES_CA: secret }, async (app) => {
			host.confirmIdentity("ada");
			app.confirmIdentity("ada");
			const { id: requestId } = await rowOf(found);
			let tries = 0;
			const answer = await signWithCertificate(
				{
					prepare: (input: Record<string, unknown>) => {
						tries += 1;
						return call(ADA, "prepare", input, tries === 1 ? host : app);
					},
					complete: (input: Record<string, unknown>) =>
						call(ADA, "complete", input, app),
				} as never,
				{ requestId, roleId: CHAIR.id },
			);
			expect(answer).toEqual({});
			expect(tries).toBe(2);
			// Older signatures stay valid with their own root, new ones have the new one.
			await settle();
			expect(await sign(BEN, found, WRITER)).toEqual({});
			const [first, second] = signaturesIn(await copyOf(found));
			expect(verifySignature(first!, newRoot).valid).toBe(true);
			expect(verifySignature(second!, authority.root).valid).toBe(true);
		});
	});

	it("can set up a gone service without losing the setup of the type", async () => {
		await withApp({}, async (app) => {
			const found = await published();
			app.confirmIdentity("ada");
			host.confirmIdentity("ada");
			const { id: requestId } = await rowOf(found);
			const answer = await signWithCertificate(
				{
					prepare: (input: Record<string, unknown>) =>
						call(ADA, "prepare", input),
					complete: (input: Record<string, unknown>) =>
						call(ADA, "complete", input, app),
				} as never,
				{ requestId, roleId: CHAIR.id },
			);
			expect(answer).toEqual({ problem: "setup" });
		});
	});
});
