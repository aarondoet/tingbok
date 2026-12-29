import { PDF } from "@libpdf/core";
import {
	definePlugin,
	type PluginExports,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	FakeClock,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { minutesPlugins } from "../../tests/helpers/minutes.ts";
import { readPdf } from "../../tests/helpers/pdf.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import type { declared } from "./actions.ts";
import manifest from "./manifest.ts";
import { sha256 } from "./requests.ts";
import { request, signature, typeSettings } from "./schema.ts";
import server from "./server.ts";
import type { Role, SignaturesExports, Version } from "./types.ts";

const ID = "tingbok:signatures" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MEETINGS = "builtin:meetings" as PluginId;
const BASE = "https://t.example.org";
const KEY = `${ID}/signatures`;

const SYSTEM: ActorRef = { kind: "system" };
const user = (id: string): ActorRef => ({ kind: "user", id });
/** Manages the meeting types. */
const ADMIN = user("admin");
/** Edits the protocols and signs none. */
const EDITOR = user("editor");
const ADA = user("ada");
const BEN = user("ben");
/** Is in the group of a role, but may not read the internal parts. */
const CLEO = user("cleo");
/** Has an account and is nobody in the directory. */
const STRANGER = user("stranger");
const NOBODY: ActorRef = { kind: "anonymous" };

const { env } = await useTestDatabase();
useLocale("en");

// -- What the plugin uses of the plugins it can do without --------------------------------------------------

const small = (
	id: string,
	version: string,
	setup: (ctx: ServerContext) => unknown,
): TestPlugin => ({
	manifest: definePlugin({
		id: id as PluginId,
		version,
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: { actions: {}, setup } as never,
});

type Mail = Parameters<PluginExports["builtin:mail"]["sendMail"]>[0];
let mails: Mail[] = [];
let mailWorks = true;
const mail = small("builtin:mail", "0.7.0", () => ({
	isConfigured: async () => mailWorks,
	sendMail: async (input: Mail) => {
		const duplicate = mails.some(
			({ idempotencyKey }) => idempotencyKey === input.idempotencyKey,
		);
		if (!duplicate) mails.push(input);
		return { deliveryId: "d", state: "queued", duplicate };
	},
}));
/** The approvals of minutes, by protocol. */
let approvals: Record<string, { state: string; stale?: boolean }> = {};
const meetings = small(MEETINGS, "0.12.0", (ctx) => {
	ctx.events.define(
		"protocol.approval-changed",
		v.object({ protocolId: v.string(), state: v.string() }),
	);
	return { approvalOf: async (id: string) => approvals[id] };
});

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};
const required = [
	...minutesPlugins.filter(({ manifest: { id } }) => id === PEOPLE),
	plugin,
];
const all = [...required, mail, meetings];

for (const check of conformanceChecks({
	plugins: all,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const NOON = "2027-03-20T11:00:00Z";
const clock = new FakeClock(NOON);
vi.spyOn(Temporal.Now, "instant").mockImplementation(() => clock.now());

const READERS = ["admin", "editor", "ada", "ben"];
const protocols: TestProtocol[] = [];
const options = {
	database: databaseFromEnv(env),
	baseUrl: BASE,
	timeZone: "Europe/Berlin",
	clock,
	protocols,
	protocolAccess: { internal: READERS, edit: ["admin", "editor"] },
	types: [
		{ id: "board", name: "Board", internalReaders: READERS },
		{ id: "open", name: "Open round", anonymousRead: true },
	],
	users: ["admin", "editor", "ada", "ben", "cleo", "stranger"].map((id) => ({
		id,
		name: id,
		email: `${id}@example.org`,
		locale: id === "ben" ? "de" : "en",
	})),
	permits: (actor: { kind: string; id?: string }, permission: string) => {
		if (actor.kind === "system") return true;
		switch (permission) {
			case "core:meeting-type.manage":
				return actor.id === "admin";
			case "core:protocol.edit":
				return actor.id === "admin" || actor.id === "editor";
			case "core:protocol.read-internal":
				return READERS.includes(actor.id ?? "");
			default:
				return true;
		}
	},
};
const host: TestHost = await createTestHost({
	plugins: all,
	...options,
} as never);
afterAll(() => host.close());

it("starts with everything it can use", () => {
	expect([...host.failures]).toEqual([]);
	// The list takes no parameters, so it has to load without any.
	expect(server.pages).toMatchObject({ "/": { initial: "waiting" } });
});

// -- People --------------------------------------------------------------------------------------------------

const people = <T>(
	fn: (exports: PluginExports["builtin:people"]) => Promise<T>,
) =>
	host.as(SYSTEM, () =>
		fn(host.exportsOf(PEOPLE) as PluginExports["builtin:people"]),
	);
const person = async (name: string, userId?: string, more: object = {}) => {
	const { personId } = await people((directory) =>
		directory.createPerson({ displayName: name, kind: "contact", ...more }),
	);
	if (userId !== undefined) {
		await people((directory) => directory.linkPerson(personId, userId));
	}
	return personId;
};
const ada = await person("Ada Adler", "ada", { email: "ada@x.example" });
const ben = await person("Ben Brandt", "ben", { email: "ben@x.example" });
const cleo = await person("Cleo Curie", "cleo", { email: "cleo@x.example" });
/** Has a mail address, but no account. */
const dora = await person("Dora Dorn", undefined, { email: "d@x.example" });
const groupOf = async (handle: string, members: string[]) => {
	const { groupId } = await people((directory) =>
		directory.createGroup({ handle, displayName: handle }),
	);
	await people((directory) =>
		directory.setMembers(
			groupId,
			members.map((personId) => ({ personId })),
		),
	);
	return groupId;
};
const chairs = await groupOf("chairs", [ada, ben]);
const writers = await groupOf("writers", [ben, cleo, dora]);

// -- Doing things --------------------------------------------------------------------------------------------

type Answers = {
	[N in keyof typeof declared]: (typeof declared)[N]["output"] extends {
		"~types"?: { output: infer O } | undefined;
	}
		? O
		: never;
};
async function callOn<N extends keyof typeof declared>(
	on: TestHost,
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
): Promise<Answers[N]> {
	return (await on.as(actor, () =>
		on.db(ID).transaction(async (tx) =>
			on.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as Answers[N];
}
const call = <N extends keyof typeof declared>(
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
) => callOn(host, actor, name, input);

/** Lets the outbox run dry. */
async function settle(on = host) {
	for (let round = 0; round < 5; round += 1) await on.deliverEvents();
}
async function report(point: string, payload: object, on = host) {
	await on
		.db(ID)
		.transaction((tx) =>
			on.hooks.run(point as never, payload as never, { tx } as never),
		);
	await settle(on);
}

/** An event of a plugin, as its outbox holds it. */
async function emitted(name: string, payload: object) {
	const schema = `plugin_${name.split("/")[0]!.replace(":", "_")}`;
	await host.admin`INSERT INTO ${host.admin(schema)}._outbox (name, payload) VALUES (${name}, ${host.admin.json(payload as never)})`;
	await settle();
}

const CHAIR: Role = {
	id: "r-chair",
	name: "Chair",
	groupId: chairs,
};
const WRITER: Role = {
	id: "r-writer",
	name: "Minute taker",
	groupId: writers,
};
const saveRoles = async (
	roles: Role[],
	{ typeId = "board", needsApproval = false, remindDays = 7 } = {},
) => {
	const answer = await call(ADMIN, "saveTypeSettings", {
		typeId,
		roles,
		level: "simple",
		needsApproval,
		remindDays,
	});
	await settle();
	return answer;
};

async function pdfOf(text: string, language = "en"): Promise<Uint8Array> {
	const pdf = PDF.create();
	pdf.setLanguage(language);
	pdf.addPage({ size: "a4" }).drawText(text, { x: 50, y: 700 });
	return pdf.save();
}
type Protocol = TestProtocol & { slug: string; typeId: string };
/** Publishes a protocol, for the first time or again. */
async function publish(found: Protocol, language?: string) {
	const internal = found.internalText !== found.publicText;
	found.publishedAt = clock.now().toString();
	found.pdfs = {
		public: await pdfOf(`Public ${randomUUID()}`, language),
		...(internal ? { internal: await pdfOf(`All ${randomUUID()}`) } : {}),
	};
	await report("protocol.publish", {
		protocolId: found.id,
		typeId: found.typeId,
	});
}
async function unpublish(found: Protocol) {
	delete found.publishedAt;
	await report("protocol.unpublish", {
		protocolId: found.id,
		typeId: found.typeId,
	});
}
let counter = 0;
const draft = (more: Partial<TestProtocol> = {}): Protocol => {
	counter += 1;
	const found: Protocol = {
		id: randomUUID(),
		slug: `board-2027-03-${String(counter).padStart(2, "0")}`,
		typeId: "board",
		date: "2027-03-15",
		publicText: "Public",
		internalText: "Public and internal",
		...more,
	};
	protocols.push(found);
	return found;
};
async function published(more: Partial<TestProtocol> = {}): Promise<Protocol> {
	const found = draft(more);
	await publish(found);
	return found;
}

const panel = (actor: ActorRef, { id }: Protocol) =>
	call(actor, "panel", { protocolId: id });
const viewOf = async (actor: ActorRef, found: Protocol) =>
	(await panel(actor, found)).view;
async function sign(actor: ActorRef, found: Protocol, role: Role) {
	const { requestId } = (await viewOf(SYSTEM, found))!;
	const answer = await call(actor, "sign", { requestId, roleId: role.id });
	await settle();
	return answer;
}
async function signFresh(actor: ActorRef, found: Protocol, role: Role) {
	host.confirmIdentity(actor.id!);
	expect(await sign(actor, found, role)).toEqual({});
}
/** Signs a protocol in both roles. */
async function signAll(found: Protocol) {
	await signFresh(ADA, found, CHAIR);
	await signFresh(BEN, found, WRITER);
}
const badges = async (actor: ActorRef, { id, typeId }: Protocol) =>
	(
		(await host.hooks.run(
			"protocol.badges" as never,
			{ protocolId: id, typeId, actor } as never,
		)) as unknown as { label: string }[][]
	).flat();
const labels = async (actor: ActorRef, found: Protocol) =>
	(await badges(actor, found)).map(({ label }) => label);

const logged = (level: string) =>
	host.logs
		.filter((entry) => entry.level === level)
		.map(({ message }) => message)
		.join("\n");

const { route } = host.surfaces(ID).routes[0]!;
const download = (
	actor: ActorRef,
	slug: string,
	version: Version = "public",
	on = host,
): Promise<Response> =>
	on.as(actor, () =>
		on
			.db(ID)
			.transaction((tx) =>
				(
					on.surfaces(ID).routes[0]!.route.handler as (
						input: unknown,
						context: unknown,
					) => Promise<Response>
				)({ version }, { db: tx, actor, params: { slug }, locale: "en" }),
			),
	);
const bytesOf = async (response: Response) =>
	new Uint8Array(await response.arrayBuffer());

let started = 0;
beforeEach(async () => {
	mails = [];
	mailWorks = true;
	approvals = {};
	protocols.length = 0;
	await host.db(ID).delete(request);
	await host.db(ID).delete(typeSettings);
	// Never the same time twice, and always the same day.
	started += 1;
	clock.set(Temporal.Instant.from(NOON).add({ minutes: 10 * started }));
});

// -- The tests -----------------------------------------------------------------------------------------------

describe("the roles of a meeting type", () => {
	it("start empty, with an approval first and a reminder after a week", async () => {
		const settings = await call(ADMIN, "typeSettings", { typeId: "board" });
		expect(settings).toEqual({
			roles: [],
			level: "simple",
			needsApproval: true,
			remindDays: 7,
			groups: [
				{ id: chairs, name: "chairs" },
				{ id: writers, name: "writers" },
			],
			approvals: true,
		});
		expect(await saveRoles([CHAIR], { remindDays: 3 })).toEqual({});
		expect(
			await call(ADMIN, "typeSettings", { typeId: "board" }),
		).toMatchObject({ roles: [CHAIR], needsApproval: false, remindDays: 3 });
	});

	it("need a name of their own and a people group that exists", async () => {
		const names = { problem: "names" };
		expect(await saveRoles([{ ...CHAIR, name: "" }])).toEqual(names);
		expect(await saveRoles([CHAIR, { ...WRITER, name: "Chair" }])).toEqual(
			names,
		);
		expect(await saveRoles([CHAIR, { ...WRITER, id: CHAIR.id }])).toEqual(
			names,
		);
		expect(await saveRoles([{ ...CHAIR, groupId: "x" }])).toEqual({
			problem: "group",
		});
	});

	it("show the page of protocols to sign to the members of their groups", async () => {
		const isSigner = async (actor: ActorRef) => {
			const { predicate } = host
				.availabilityPredicates()
				.find(({ key }) => key === `${ID}/signer`)!;
			return predicate(actor as never);
		};
		expect(await isSigner(ADA)).toBe(false);
		await saveRoles([CHAIR]);
		expect(await isSigner(ADA)).toBe(true);
		expect(await isSigner(CLEO)).toBe(false);
		expect(await isSigner(STRANGER)).toBe(false);
		expect(await isSigner(NOBODY)).toBe(false);
	});
});

describe("a published protocol", () => {
	it("needs signatures when its meeting type has roles", async () => {
		await saveRoles([CHAIR, WRITER]);
		const found = await published();
		expect(await viewOf(EDITOR, found)).toEqual({
			requestId: expect.any(String),
			state: "open",
			level: "simple",
			timeZone: "Europe/Berlin",
			roles: [
				{ id: CHAIR.id, name: "Chair" },
				{ id: WRITER.id, name: "Minute taker" },
			],
			publicHash: sha256(found.pdfs!.public!),
			internalHash: sha256(found.pdfs!.internal!),
		});
		expect(await labels(NOBODY, found)).toEqual([
			"Signature missing: Chair and Minute taker",
		]);
		expect((await panel(EDITOR, found)).mayRequest).toBe(false);
	});

	it("needs none without roles, and none that was published before there were any", async () => {
		const found = await published();
		expect(await panel(EDITOR, found)).toEqual({
			slug: found.slug,
			mayRequest: false,
		});
		clock.advance({ hours: 1 });
		await saveRoles([CHAIR]);
		// The event of the publication arrives again, or late.
		const { id: protocolId, typeId } = found;
		await report("protocol.publish", { protocolId, typeId });
		expect((await panel(EDITOR, found)).view).toBeUndefined();
		expect((await panel(ADA, found)).mayRequest).toBe(false);
		expect((await panel(EDITOR, found)).mayRequest).toBe(true);
		expect(await call(EDITOR, "ask", { protocolId })).toEqual({ done: true });
		expect((await viewOf(EDITOR, found))?.state).toBe("open");
		expect((await panel(EDITOR, found)).mayRequest).toBe(false);
	});

	it("cannot be asked for signatures without roles, or as a draft", async () => {
		const found = await published();
		const ask = { protocolId: found.id };
		expect(await call(EDITOR, "ask", ask)).toEqual({ done: false });
		await saveRoles([CHAIR]);
		delete found.publishedAt;
		expect(await call(EDITOR, "ask", ask)).toEqual({ done: false });
		expect(await panel(EDITOR, found)).toEqual({ mayRequest: false });
	});

	it("cannot be signed when one of its files was not kept", async () => {
		await saveRoles([CHAIR]);
		const found = draft();
		await publish(found);
		const { id: protocolId, typeId } = found;
		for (const pdfs of [{}, { public: await pdfOf("P") }]) {
			await host.db(ID).delete(request);
			found.pdfs = pdfs;
			await report("protocol.publish", { protocolId, typeId });
			expect(await viewOf(EDITOR, found)).toBeUndefined();
		}
		expect(logged("warn")).toContain("its stored PDF is missing");
	});

	it("shows visitors the public checksum only, and nothing when they may not read it", async () => {
		const earlier = await published({ typeId: "open" });
		await saveRoles([CHAIR], { typeId: "open" });
		await saveRoles([CHAIR]);
		const open = await published({ typeId: "open" });
		const closed = await published();
		const view = await viewOf(NOBODY, open);
		expect(view!.publicHash).toBe(sha256(open.pdfs!.public!));
		expect(view!.internalHash).toBeUndefined();
		expect(await panel(NOBODY, closed)).toEqual({ mayRequest: false });
		const details = (slug?: string) => call(NOBODY, "details", { slug });
		expect(await details(open.slug)).toEqual({
			protocol: {
				slug: open.slug,
				typeName: "Open round",
				date: "2027-03-15",
				view,
			},
		});
		expect(await details(earlier.slug)).toEqual({});
		expect(await details(closed.slug)).toEqual({});
		expect(await details("nothing")).toEqual({});
		expect(await details()).toEqual({});
	});

	it("waits for the approval of its minutes when the meeting type asks for that", async () => {
		await saveRoles([CHAIR], { needsApproval: true });
		const found = await published();
		const state = async () => (await viewOf(ADA, found))!.state;
		const changed = () =>
			emitted("builtin:meetings/protocol.approval-changed", {
				protocolId: found.id,
				state: "approved",
			});
		expect(await state()).toBe("waiting");
		expect(mails).toEqual([]);
		approvals[found.id] = { state: "unapproved" };
		await changed();
		expect(await state()).toBe("waiting");
		host.confirmIdentity("ada");
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "approval" });

		approvals[found.id] = { state: "approved" };
		await changed();
		expect(await state()).toBe("open");
		expect(mails).toHaveLength(2);
		approvals[found.id] = { state: "approved", stale: true };
		await changed();
		expect(await state()).toBe("waiting");
		expect((await call(ADA, "waiting")).protocols).toEqual([]);
		approvals[found.id] = { state: "circulation" };
		await changed();
		expect(await sign(ADA, found, CHAIR)).toEqual({});
		expect(await state()).toBe("signed");
	});
});

describe("signing", () => {
	beforeEach(() => saveRoles([CHAIR, WRITER]));

	it("takes a fresh sign-in, and is complete once every role signed", async () => {
		const found = await published();
		expect((await viewOf(ADA, found))!.own).toEqual({
			roles: [CHAIR.id],
			mayRead: true,
		});
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "confirm" });
		host.confirmIdentity("ada");
		const until = clock
			.now()
			.add({ minutes: 5 })
			.toZonedDateTimeISO("Europe/Berlin")
			.toPlainDateTime()
			.toString({ smallestUnit: "minute" });
		expect((await viewOf(ADA, found))!.own!.confirmedUntil).toBe(until);
		clock.advance({ minutes: 6 });
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "confirm" });

		await signFresh(ADA, found, CHAIR);
		const view = await viewOf(ADA, found);
		expect(view).toMatchObject({
			state: "open",
			roles: [{ signature: { name: "Ada Adler" } }, {}],
		});
		expect(view!.own).toBeUndefined();
		expect(await labels(NOBODY, found)).toEqual([
			"Signature missing: Minute taker",
			"Chair: Ada Adler, Mar 20, 2027",
		]);
		await signFresh(BEN, found, WRITER);
		expect((await viewOf(EDITOR, found))!.state).toBe("signed");
		expect(await badges(NOBODY, found)).toEqual([
			{ label: "Signed", tone: "success" },
			{ label: "Chair: Ada Adler, Mar 20, 2027", tone: "neutral" },
			{ label: "Minute taker: Ben Brandt, Mar 20, 2027", tone: "neutral" },
		]);
		const long = { ...CHAIR, name: "Chair ".repeat(40) };
		await host
			.db(ID)
			.update(request)
			.set({ roles: [long, WRITER] });
		for (const label of await labels(NOBODY, found)) {
			expect(label.length).toBeLessThanOrEqual(200);
		}
		const entries = await host.admin`
			SELECT action, data FROM plugin_tingbok_signatures._audit
			WHERE subject = ${found.id} ORDER BY id`;
		expect(entries).toHaveLength(2);
	});

	it("is refused to whoever is not in the group, and nobody signs twice", async () => {
		const found = await published();
		for (const actor of [EDITOR, STRANGER, ADA, BEN]) {
			host.confirmIdentity(actor.id!);
		}
		expect(await sign(EDITOR, found, CHAIR)).toEqual({ problem: "not-member" });
		expect(await sign(ADA, found, WRITER)).toEqual({ problem: "not-member" });

		// Ben is in both groups and has to choose.
		expect((await viewOf(BEN, found))!.own!.roles).toEqual([
			CHAIR.id,
			WRITER.id,
		]);
		expect(await sign(BEN, found, CHAIR)).toEqual({});
		expect(await sign(BEN, found, WRITER)).toEqual({ problem: "twice" });
		expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "taken" });
	});

	it("needs the right to read everything that is signed", async () => {
		const found = await published();
		host.confirmIdentity("cleo");
		expect((await viewOf(CLEO, found))!.own).toMatchObject({
			roles: [WRITER.id],
			mayRead: false,
		});
		expect(await sign(CLEO, found, WRITER)).toEqual({ problem: "internal" });
		expect((await call(CLEO, "waiting")).protocols).toEqual([]);
	});

	it("is about the exact files: a changed or lost one is refused", async () => {
		const found = await published();
		const { requestId } = (await viewOf(ADA, found))!;
		host.confirmIdentity("ada");
		const kept = found.pdfs!;
		for (const pdfs of [
			{ ...kept, public: await pdfOf("Other") },
			{ ...kept, internal: await pdfOf("Other") },
			{ public: kept.public! },
		]) {
			found.pdfs = pdfs;
			expect(await sign(ADA, found, CHAIR)).toEqual({ problem: "file" });
		}
		expect(logged("error")).toContain("is missing or was changed");
		clock.advance({ seconds: 1 });
		await publish(found);
		// The page still shows the publication from before.
		expect(await call(ADA, "sign", { requestId, roleId: CHAIR.id })).toEqual({
			problem: "gone",
		});
	});

	it("notices a new publication before its event arrives", async () => {
		const found = await published();
		const { requestId } = (await viewOf(ADA, found))!;
		host.confirmIdentity("ada");
		found.publishedAt = clock.now().add({ minutes: 1 }).toString();
		expect(await call(ADA, "sign", { requestId, roleId: CHAIR.id })).toEqual({
			problem: "gone",
		});
		expect(await viewOf(ADA, found)).toBeUndefined();
		expect((await call(ADA, "waiting")).protocols).toEqual([]);
	});

	it("lists what waits for somebody, the oldest first", async () => {
		const first = await published();
		clock.advance({ hours: 24 });
		const second = await published({ date: "2027-03-16T18:30" });
		await signFresh(ADA, second, CHAIR);
		expect(await call(BEN, "waiting")).toEqual({
			protocols: [
				{
					slug: first.slug,
					typeName: "Board",
					date: "2027-03-15",
					roles: ["Chair", "Minute taker"],
					since: "2027-03-20",
				},
				{
					slug: second.slug,
					typeName: "Board",
					date: "2027-03-16",
					roles: ["Minute taker"],
					since: "2027-03-21",
				},
			],
			more: false,
		});
		expect((await call(ADA, "waiting")).protocols).toHaveLength(1);
		const none = { protocols: [], more: false };
		expect(await call(STRANGER, "waiting")).toEqual(none);
	});

	it("lists a hundred protocols at most", async () => {
		const found = await published();
		const [row] = await host.db(ID).select().from(request);
		await host
			.db(ID)
			.insert(request)
			.values(
				Array.from({ length: 100 }, (_, index) => {
					const { id } = draft({ publishedAt: found.publishedAt! });
					return { ...row!, id: `more-${index}`, protocolId: id };
				}),
			);
		const { protocols: listed, more } = await call(ADA, "waiting");
		expect([listed.length, more]).toEqual([100, true]);
	});
});

describe("the end of a publication", () => {
	beforeEach(() => saveRoles([CHAIR, WRITER]));

	it("voids the signatures, and the next one needs new ones", async () => {
		const found = await published();
		await signFresh(ADA, found, CHAIR);
		clock.advance({ hours: 1 });
		await unpublish(found);
		expect(await labels(EDITOR, found)).toEqual([
			"Signatures void since Mar 20, 2027",
		]);
		expect(await labels(CLEO, found)).toEqual([]);
		expect(await labels(NOBODY, found)).toEqual([]);
		// Again: the event may arrive twice.
		await unpublish(found);
		expect(await host.db(ID).select().from(request)).toHaveLength(1);

		await publish(found);
		const { view, voided } = await panel(EDITOR, found);
		expect(view!.roles.map((role) => role.signature)).toEqual([
			undefined,
			undefined,
		]);
		expect(voided!.signatures).toEqual([
			{ role: "Chair", name: "Ada Adler", at: expect.any(String) },
		]);
		expect((await panel(CLEO, found)).voided).toBeUndefined();
	});

	it("leaves no record of a request that nobody signed", async () => {
		const found = await published();
		clock.advance({ seconds: 1 });
		await publish(found);
		expect(await host.db(ID).select().from(request)).toHaveLength(1);
		protocols.length = 0;
		await report("protocol.delete", { protocolId: found.id, typeId: "board" });
		expect(await host.db(ID).select().from(request)).toEqual([]);
	});
});

describe("a change of the roles", () => {
	it("reaches the protocols nobody signed yet, and no others", async () => {
		await saveRoles([CHAIR, WRITER]);
		const unsigned = await published();
		const signed = await published();
		await signFresh(ADA, signed, CHAIR);
		mails = [];
		await saveRoles([WRITER]);
		const rolesOf = async (found: Protocol) =>
			(await viewOf(SYSTEM, found))?.roles.map(({ name }) => name);
		expect(await rolesOf(unsigned)).toEqual(["Minute taker"]);
		expect(await rolesOf(signed)).toEqual(["Chair", "Minute taker"]);
		await saveRoles([]);
		expect(await rolesOf(unsigned)).toBeUndefined();
		expect(await rolesOf(signed)).toEqual(["Chair", "Minute taker"]);
	});
});

describe("the mails", () => {
	const subjects = () =>
		mails.map(({ to, subject }) => `${String(to)}: ${subject}`).sort();

	it("go to everybody who can sign, once, in their language", async () => {
		await saveRoles([CHAIR, WRITER]);
		const found = await published();
		// Cleo may not read everything, and Dora has no account.
		expect(subjects()).toEqual([
			"ada@example.org: Please sign: Board, March 15, 2027",
			"ben@example.org: Bitte unterschreiben: Board, 15. März 2027",
		]);
		const [toAda] = mails.filter(({ to }) => to === "ada@example.org");
		expect(toAda!.text).toBe(
			[
				"The protocol Board, March 15, 2027 is waiting for your signature.",
				"You can sign for: Chair.",
				`${BASE}/protocols/${found.slug}#signatures`,
			].join("\n\n"),
		);
		const { id: protocolId, typeId } = found;
		await emitted(`${ID}/signatures.requested`, { protocolId, typeId });
		expect(mails).toHaveLength(2);
	});

	it("are not sent when mail does not work", async () => {
		mailWorks = false;
		await saveRoles([CHAIR]);
		await published();
		expect(mails).toEqual([]);
	});

	it("remind once whoever is still missing and takes reminders", async () => {
		await saveRoles([CHAIR, WRITER], { remindDays: 3 });
		const found = await published();
		const { requestId } = (await viewOf(SYSTEM, found))!;
		const [job] = host.enqueued
			.filter(({ name, key }) => name === `${ID}/remind` && key === requestId)
			.slice(-1);
		expect(job!.payload).toEqual({ protocolId: found.id, requestId });
		const remind = () => host.runJob(ID, "remind", job!.payload);
		await signFresh(ADA, found, CHAIR);
		mails = [];
		await people((directory) =>
			directory.updatePerson(ben, { reminders: false }),
		);
		await remind();
		expect(mails).toEqual([]);
		await people((directory) =>
			directory.updatePerson(ben, { reminders: true }),
		);
		await remind();
		await remind();
		expect(subjects()).toEqual([
			"ben@example.org: Erinnerung: bitte unterschreiben: Board, 15. März 2027",
		]);
		await signFresh(BEN, found, WRITER);
		mails = [];
		await remind();
		expect(mails).toEqual([]);
	});

	it("do not go to somebody who has signed in another role", async () => {
		await saveRoles([CHAIR, WRITER]);
		const found = await published();
		const { requestId } = (await viewOf(SYSTEM, found))!;
		await signFresh(BEN, found, CHAIR);
		mails = [];
		await host.runJob(ID, "remind", { protocolId: found.id, requestId });
		expect(mails).toEqual([]);
	});

	it("remind of nothing that cannot be signed any more", async () => {
		await saveRoles([CHAIR], { needsApproval: true, remindDays: 1 });
		const found = draft();
		approvals[found.id] = { state: "approved" };
		await publish(found);
		const { requestId } = (await viewOf(SYSTEM, found))!;
		mails = [];
		const remind = () =>
			host.runJob(ID, "remind", { protocolId: found.id, requestId });
		approvals = {};
		await remind();
		clock.advance({ seconds: 1 });
		await publish(found);
		await remind();
		expect(mails).toEqual([]);
	});

	it("remind of nothing without a reminder, or once its day is over", async () => {
		const reminders = () =>
			host.enqueued.filter(({ name }) => name === `${ID}/remind`).length;
		const before = reminders();
		await saveRoles([CHAIR], { remindDays: 0 });
		const found = await published();
		await saveRoles([CHAIR], { remindDays: 1 });
		expect(reminders()).toBe(before + 1);
		clock.advance({ hours: 48 });
		const { id: protocolId, typeId } = found;
		await emitted(`${ID}/signatures.requested`, { protocolId, typeId });
		expect(reminders()).toBe(before + 1);
		// Somebody removed the settings in between.
		await host.db(ID).delete(typeSettings);
		await emitted(`${ID}/signatures.requested`, { protocolId, typeId });
		expect(reminders()).toBe(before + 1);
	});
});

describe("the signed copy", () => {
	beforeEach(async () => {
		await saveRoles([CHAIR, WRITER]);
		await saveRoles([CHAIR, WRITER], { typeId: "open" });
	});

	it("is the published file with a page about the signatures", async () => {
		expect(route.auth).toBe("public");
		const found = await published({ typeId: "open" });
		expect((await download(NOBODY, found.slug)).status).toBe(404);
		await signAll(found);
		const response = await download(NOBODY, found.slug);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-disposition")).toBe(
			`attachment; filename="${found.slug}-signed.pdf"`,
		);
		const copy = await bytesOf(response);
		const original = found.pdfs!.public!;
		expect(sha256(copy.subarray(0, original.length))).toBe(sha256(original));
		const { pages, text } = await readPdf(copy);
		expect(pages).toBe(2);
		expect(text).toContain("Open round, March 15, 2027");
		expect(text).toContain("Ada Adler");
		expect(text).toContain("Minute taker");
		expect(text).toContain("Ben Brandt");
		expect(text).toContain(sha256(original));
		expect(text).not.toContain(sha256(found.pdfs!.internal!));
		// Always the same file.
		const again = await bytesOf(await download(EDITOR, found.slug));
		expect(sha256(again)).toBe(sha256(copy));
	});

	it("has a complete version for the readers of the internal parts", async () => {
		const found = await published({ typeId: "open" });
		await signAll(found);
		const get = (actor: ActorRef) => download(actor, found.slug, "internal");
		expect((await get(NOBODY)).status).toBe(404);
		expect((await get(CLEO)).status).toBe(404);
		const { text } = await readPdf(await bytesOf(await get(EDITOR)));
		expect(text).toContain(sha256(found.pdfs!.internal!));
		expect(text).toContain(sha256(found.pdfs!.public!));
		expect((await download(EDITOR, "nothing")).status).toBe(404);
	});

	it("has no complete version without internal parts", async () => {
		const found = await published({ internalText: "Public" });
		await signAll(found);
		expect((await viewOf(EDITOR, found))!.internalHash).toBeUndefined();
		expect((await download(EDITOR, found.slug, "internal")).status).toBe(404);
		expect((await download(EDITOR, found.slug)).status).toBe(200);
	});

	it("is refused when the published file is not the signed one any more", async () => {
		const found = await published();
		const row = async () => (await host.db(ID).select().from(request))[0]!;
		await signFresh(ADA, found, CHAIR);
		host.confirmIdentity("ben");
		await call(BEN, "sign", {
			requestId: (await row()).id,
			roleId: WRITER.id,
		});
		// Before the copy was made.
		const kept = found.pdfs!;
		found.pdfs = { ...kept, public: await pdfOf("Other") };
		expect((await download(EDITOR, found.slug)).status).toBe(409);
		expect(logged("error")).toContain("is missing or was changed");
		found.pdfs = { internal: kept.internal! };
		expect((await download(EDITOR, found.slug)).status).toBe(409);
		found.pdfs = kept;
		await settle();
		expect((await download(EDITOR, found.slug)).status).toBe(200);
	});

	it("is one file, also when two people ask for it at the same moment", async () => {
		const found = await published();
		await signFresh(ADA, found, CHAIR);
		host.confirmIdentity("ben");
		const { requestId } = (await viewOf(SYSTEM, found))!;
		await call(BEN, "sign", { requestId, roleId: WRITER.id });
		// Both find no copy, then wait for the lock.
		const both = await host.admin.begin(async (sql) => {
			// raw-sql: a lock held outside the plugin's own small pool.
			await sql`SELECT * FROM plugin_tingbok_signatures.request FOR UPDATE`;
			const asked = [EDITOR, ADA].map(async (actor) =>
				sha256(await bytesOf(await download(actor, found.slug))),
			);
			await expect
				.poll(async () => {
					const [row] =
						await host.admin`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`;
					return row!["waiting"] as number;
				})
				.toBe(2);
			return { asked };
		});
		expect(new Set(await Promise.all(both.asked)).size).toBe(1);
	});

	it("fails when the storage does", async () => {
		const found = await published();
		await signAll(found);
		found.pdfs = { ...found.pdfs, public: new Uint8Array([1, 2, 3]) };
		const publicHash = sha256(found.pdfs.public!);
		await host.db(ID).update(request).set({ publicHash });
		await report("builtin:people/person.forgotten", { personId: cleo });
		await report("builtin:people/person.forgotten", { personId: ada });
		await expect(download(EDITOR, found.slug)).rejects.toThrow();
	});

	it("is not made for a protocol that was unpublished right after", async () => {
		const found = await published();
		await signFresh(ADA, found, CHAIR);
		host.confirmIdentity("ben");
		const [row] = await host.db(ID).select().from(request);
		await call(BEN, "sign", { requestId: row!.id, roleId: WRITER.id });
		await host.db(ID).delete(request);
		await settle();
		expect(
			host.logs.filter(({ level }) => level === "error").at(-1)?.message,
		).not.toContain("copy");
	});
});

describe("for other plugins", () => {
	const exports = () => host.exportsOf(ID) as SignaturesExports;

	it("says how far the signatures are and gives the signed copy", async () => {
		await saveRoles([CHAIR, WRITER]);
		const plain = draft();
		expect(await exports().statusOf(plain.id)).toBeUndefined();
		const found = await published();
		const status = () => exports().statusOf(found.id);
		const copy = (version?: Version) =>
			exports().signedPdf({
				protocolId: found.id,
				...(version === undefined ? {} : { version }),
			});
		expect(await status()).toEqual({
			state: "open",
			missing: ["Chair", "Minute taker"],
		});
		expect(await copy()).toBeUndefined();
		await signAll(found);
		expect(await status()).toEqual({ state: "signed", missing: [] });
		expect((await copy())!.filename).toBe(`${found.slug}-signed.pdf`);
		expect((await copy("internal"))!.bytes.length).toBeGreaterThan(1000);
		await host.as(CLEO, async () => {
			expect(await copy()).toBeDefined();
			expect(await copy("internal")).toBeUndefined();
		});
		await host.as(NOBODY, async () => {
			expect(await status()).toBeUndefined();
			expect(await copy()).toBeUndefined();
		});
	});
});

describe("people", () => {
	it("keep their signatures when they are merged, and cannot sign again", async () => {
		await saveRoles([CHAIR, WRITER]);
		const found = await published();
		await signFresh(ADA, found, CHAIR);
		await report("builtin:people/person.merged", {
			fromPersonId: ada,
			intoPersonId: ben,
		});
		expect((await viewOf(BEN, found))!.own).toBeUndefined();
		host.confirmIdentity("ben");
		expect(await sign(BEN, found, WRITER)).toEqual({ problem: "twice" });
	});

	it("are not forgotten while a signature is in force, and lose their name then", async () => {
		await saveRoles([CHAIR]);
		const found = await published();
		const objections = async (personId: string) =>
			(
				(await host.hooks.run(
					"builtin:people/person.before-forget" as never,
					{ personId } as never,
				)) as unknown as unknown[]
			).filter((answer) => answer !== undefined);
		expect(await objections(ada)).toEqual([]);
		await signFresh(ADA, found, CHAIR);
		expect(await objections(ada)).toHaveLength(1);
		const before = await bytesOf(await download(EDITOR, found.slug));
		expect((await readPdf(before)).text).toContain("Ada Adler");
		// An admin did it anyway.
		await report("builtin:people/person.forgotten", { personId: ada });
		expect((await viewOf(EDITOR, found))!.roles[0]!.signature).toEqual({
			at: expect.any(String),
		});
		expect((await labels(EDITOR, found))[1]).toContain("Name removed");
		const { text } = await readPdf(
			await bytesOf(await download(EDITOR, found.slug)),
		);
		expect(text).toContain("Name removed");
		expect(text).not.toContain("Ada Adler");
		await unpublish(found);
		expect(await objections(ada)).toEqual([]);
	});
});

describe("the data set", () => {
	it("has a record for each publication somebody signed", async () => {
		await saveRoles([CHAIR, WRITER]);
		const first = await published();
		await published();
		await signAll(first);
		const list = async (query: object = {}) =>
			(await host.datasets.list(KEY, { limit: 10, ...query })).refs;
		const refs = await list();
		expect(refs).toHaveLength(1);
		const [half] = protocols.slice(-1) as [Protocol];
		expect(refs[0]!.at.toString()).toBe(clock.now().toString());
		const owned = (kind: string, id: string) =>
			list({ owner: { kind, id } }).then(({ length }) => length);
		expect(await owned("person", ada)).toBe(1);
		expect(await owned("person", cleo)).toBe(0);
		expect(await owned("protocol", first.id)).toBe(1);
		expect(await owned("protocol", "x")).toBe(0);
		expect(await owned("meetingType", "board")).toBe(1);
		expect(await owned("meetingType", "open")).toBe(0);
		expect(await list({ olderThan: clock.now() })).toEqual([]);
		const later = clock.now().add({ seconds: 1 });
		expect(await list({ olderThan: later })).toHaveLength(1);

		const ids = [refs[0]!.id];
		expect([...(await host.datasets.titles(KEY, ids)).values()]).toEqual([
			"Board 2027-03-15",
		]);
		const [record] = await host.as(ADMIN, () =>
			host.datasets.disclose(KEY, {
				ids,
				subject: { person: [ada] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(record).toMatchObject({
			others: 1,
			data: { signatures: [{ name: "Ada Adler", role: "Chair" }] },
		});
		expect(record!.summary).toContain("Signed as:** Chair");
		expect(JSON.stringify(record)).not.toContain("Ben Brandt");
		await signFresh(ADA, half, CHAIR);
		const [created] = await host
			.db(ID)
			.select({ at: request.createdAt })
			.from(request)
			.where(eq(request.protocolId, half.id));
		const [open] = await list({ owner: { kind: "protocol", id: half.id } });
		expect(open!.at.equals(created!.at)).toBe(true);
	});

	it("is read in pages, and can be deleted with the copies, but not in a dry run", async () => {
		await saveRoles([CHAIR]);
		const first = await published();
		const second = await published();
		await signFresh(ADA, first, CHAIR);
		await signFresh(ADA, second, CHAIR);
		await unpublish(second);
		const page = await host.datasets.list(KEY, { limit: 1 });
		const rest = await host.datasets.list(KEY, {
			limit: 1,
			cursor: page.cursor!,
		});
		expect(rest.cursor).toBeUndefined();
		const ids = [...page.refs, ...rest.refs].map(({ id }) => id).sort();
		expect(ids).toHaveLength(2);
		const [open] = await host
			.db(ID)
			.select({ id: request.id })
			.from(request)
			.where(eq(request.protocolId, first.id));
		const purge = (dryRun: boolean) =>
			host.datasets.purge(KEY, { ids: [open!.id, "x"], dryRun } as never);
		expect(await purge(true)).toEqual([open!.id]);
		expect((await download(EDITOR, first.slug)).status).toBe(200);
		expect(await purge(false)).toEqual([open!.id]);
		expect((await download(EDITOR, first.slug)).status).toBe(404);
		expect(await host.db(ID).select().from(signature)).toHaveLength(1);
	});
});

it("works without the plugins it can do without", async () => {
	const scratch = await createTestHost({
		plugins: required,
		...options,
	} as never);
	try {
		expect([...scratch.failures]).toEqual([]);
		const settings = await callOn(scratch, ADMIN, "typeSettings", {
			typeId: "board",
		});
		expect(settings.approvals).toBe(false);
	} finally {
		await scratch.close();
	}
});
