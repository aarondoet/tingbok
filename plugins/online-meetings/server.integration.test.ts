import {
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type FakeBigBlueButton,
	startFakeBigBlueButton,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { decodeJwt } from "jose";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	SOURCE_FIXTURE,
} from "../../tests/confidentiality/fixtures.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import type { RoomAnswer } from "./actions.ts";
import manifest, { type TypeSettings } from "./manifest.ts";
import { joinPage } from "./paths.ts";
import { readRoomKey } from "./room.ts";
import { roomKey } from "./schema.ts";
import server from "./server.ts";
import type { OnlineMeetingsExports, VideoProvider } from "./types.ts";

const ID = "tingbok:online-meetings" as PluginId;
const MEETINGS = "builtin:meetings" as PluginId;
const BASE = "https://t.example.org";
const BOARD = "type-board";
const P1 = "0198c000-0000-7000-8000-000000000001";
const P2 = "0198c000-0000-7000-8000-000000000002";

const { env } = await useTestDatabase();
useLocale("en");

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

/** The URL the block of a meeting names, by protocol. */
const typedUrls = new Map<string, string>();

/** What this plugin uses of `builtin:meetings`: the hook point, and the URL it leads to. */
const meetings: TestPlugin = {
	manifest: definePlugin({
		id: MEETINGS,
		version: "0.9.0",
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
		hookPoints: [{ name: "meeting.url", modes: ["resolve"] }],
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => ({
			meetingUrlOf: async (protocolId: string) =>
				typedUrls.get(protocolId) ??
				(await ctx.hooks.run("builtin:meetings/meeting.url", {
					protocolId,
					typeId: (await ctx.protocols.get(protocolId))!.typeId,
				})),
		}),
	} as never,
};

const TALK = "example:talk" as PluginId;

/** A plugin with a video service of its own, and what the service is asked. */
const talk = (service: Partial<VideoProvider> = {}): TestPlugin => ({
	manifest: definePlugin({
		id: TALK,
		version: "1.0.0",
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
		dependencies: { required: { [ID]: ">=0.0.0" } },
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			ctx.plugins.get("tingbok:online-meetings")!.registerProvider({
				id: "rooms",
				label: (() => "Talk rooms") as never,
				joinUrl: async ({ id }) => `https://talk.example.org/${id}`,
				...service,
			});
		},
	} as never,
});

/** Forgets the events of the tests before: they share a database. */
async function forgetEarlier(joined: unknown[]): Promise<void> {
	await host!.deliverEvents();
	joined.length = 0;
}

/** A plugin that notes who joins. */
const listener = (joined: unknown[]): TestPlugin => {
	const { manifest: base } = talk();
	return {
		manifest: { ...base, id: "example:listener" as PluginId },
		server: {
			actions: {},
			setup: (ctx: ServerContext) => {
				ctx.hooks.after("tingbok:online-meetings/meeting.joined", (event) => {
					joined.push(event);
				});
			},
		} as never,
	};
};

for (const check of conformanceChecks({
	plugins: [meetings, plugin],
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

let host: TestHost | undefined;
let bbb: FakeBigBlueButton | undefined;
afterEach(async () => {
	typedUrls.clear();
	await host?.close();
	await bbb?.close();
	host = undefined;
	bbb = undefined;
});

const user = (id: string, name: string) => ({
	id,
	name,
	email: `${id}@example.org`,
	locale: "en",
});

const MEMBER = { kind: "user", id: "member" } as const;
const EDITOR = { kind: "user", id: "editor" } as const;
/** Reads the public version only. */
const READER = { kind: "user", id: "reader" } as const;
type Actor = { kind: string; id?: string };

/** The wall-clock time (UTC) this many minutes from now. */
const inMinutes = (minutes: number) =>
	Temporal.Now.zonedDateTimeISO("UTC")
		.add({ minutes })
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" });

const meeting = (over: Partial<TestProtocol> = {}): TestProtocol => ({
	id: P1,
	slug: "board-1",
	typeId: BOARD,
	status: "planned",
	date: inMinutes(5),
	publicText: "",
	internalText: SOURCE_FIXTURE,
	...over,
});

async function start(
	settings: Partial<TypeSettings>,
	protocols: TestProtocol[] = [meeting()],
	{
		more = [],
		...options
	}: Partial<TestHostOptions> & {
		/** Plugins that add a video service. */
		more?: TestPlugin[];
	} = {},
): Promise<TestHost> {
	host = await createTestHost({
		plugins: [meetings, plugin, ...more],
		database: databaseFromEnv(env),
		baseUrl: BASE,
		types: [{ id: BOARD, name: "Board" }],
		protocols,
		protocolAccess: { internal: ["member"], edit: ["editor"] },
		users: [
			user("member", "Mia Member"),
			user("editor", "Eda Editor"),
			user("reader", "Rob Reader"),
		],
		...options,
	});
	expect([...host.failures]).toEqual([]);
	await store(settings);
	return host;
}

const store = (settings: Partial<TypeSettings>) =>
	host!
		.settingsOf(ID)!
		.type(BOARD)
		.set(settings as never, { actor: { kind: "plugin", id: ID } });

const JITSI = {
	provider: "jitsi",
	jitsiUrl: "https://meet.example.org",
} as const;
const TOKENS = { ...JITSI, jitsiAppId: "app", jitsiSecret: "the-app-secret" };

async function startBbb(): Promise<Partial<TypeSettings>> {
	bbb = await startFakeBigBlueButton({ secret: "the-bbb-secret" });
	return {
		provider: "bigbluebutton",
		bbbUrl: bbb.url,
		bbbSecret: "the-bbb-secret",
	};
}

const run = <T>(name: string, input: unknown, actor: Actor) =>
	host!.action(ID, name)!.def.handler(
		input as never,
		{
			db: host!.db(ID),
			actor,
		} as never,
	) as Promise<T>;

const status = (actor: Actor = MEMBER, protocol = P1) =>
	run<RoomAnswer>("status", { protocol }, actor);

const urlOf = (protocolId = P1) =>
	(
		host!.exportsOf(MEETINGS) as {
			meetingUrlOf(id: string): Promise<string | undefined>;
		}
	).meetingUrlOf(protocolId);

/** Follows the link behind the Join button, as the host does for this person. */
async function join(actor: Actor = MEMBER, protocol = P1): Promise<string> {
	const [{ route }] = host!.surfaces(ID).routes as unknown as [
		{ route: { auth?: string; handler: (...args: unknown[]) => unknown } },
	];
	expect(route.auth).toBe("public");
	const response = (await route.handler(undefined, {
		db: host!.db(ID),
		actor,
		params: { protocol },
		headers: new Headers(),
	})) as Response;
	expect(response.status).toBe(303);
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	return response.headers.get("location")!;
}

describe("the URL of a meeting", () => {
	it("is the link into the room once the type has a video server, and nothing before", async () => {
		await start({});
		expect(await urlOf()).toBeUndefined();
		await store(JITSI);
		expect(await urlOf()).toBe(
			`${BASE}/api/v1/plugins/tingbok/online-meetings/join/${P1}`,
		);
		await store({ jitsiAppId: "app" });
		expect(await urlOf()).toBeUndefined();
	});
});

describe("the status of a room", () => {
	it("is open shortly before the start, for the readers of the internal parts", async () => {
		await start(JITSI);
		const open = {
			state: "open",
			room: expect.stringMatching(/^Board \d{4}-\d\d-\d\d$/),
			slug: "board-1",
			joinUrl: `/api/v1/plugins/tingbok/online-meetings/join/${P1}`,
		};
		expect(await status(MEMBER)).toEqual(open);
		expect(await status(EDITOR)).toEqual(open);
		expect(await status(READER)).toEqual({ state: "none" });
		expect(await status({ kind: "anonymous" })).toEqual({ state: "none" });
		expect(await status({ kind: "system" }, "gone")).toEqual({
			state: "none",
		});
	});

	it("says when the room opens, in the time zone of the meeting", async () => {
		const meetingStart = Temporal.Now.zonedDateTimeISO("Europe/Berlin")
			.add({ hours: 3 })
			.toPlainDateTime()
			.round("minute");
		await start(
			{ ...JITSI, openMinutes: 30 },
			[meeting({ date: meetingStart.toString({ smallestUnit: "minute" }) })],
			{ timeZone: "Europe/Berlin" },
		);
		const answer = (await status()) as Extract<RoomAnswer, { state: "early" }>;
		expect(answer.state).toBe("early");
		expect(answer.opensAt).toBe(
			meetingStart
				.subtract({ minutes: 30 })
				.toString({ smallestUnit: "minute" }),
		);
		expect(answer.opensInSeconds).toBeGreaterThan(2.4 * 3600);
		expect(answer.opensInSeconds).toBeLessThan(2.6 * 3600);
	});

	it("is over when the minutes are a draft", async () => {
		await start(JITSI, [meeting({ status: "draft" })]);
		expect(await status()).toMatchObject({ state: "ended", slug: "board-1" });
	});

	it("is nothing without a video server, and when the meeting names another place", async () => {
		await start({});
		expect(await status()).toEqual({ state: "none" });
		await store(JITSI);
		typedUrls.set(P1, "https://elsewhere.example.org");
		expect(await status()).toEqual({ state: "none" });
	});
});

describe("the link into a room", () => {
	it("asks a visitor to sign in, and leads back to the join page", async () => {
		await start(JITSI);
		const signIn = new URL(await join({ kind: "anonymous" }), BASE);
		expect(signIn.pathname).toBe("/login");
		expect(signIn.searchParams.get("redirect")).toBe(joinPage(P1));
	});

	it("sends everybody it cannot let in to the join page", async () => {
		await start(JITSI, [meeting(), meeting({ id: P2, date: inMinutes(60) })]);
		const page = joinPage(P1);
		expect(await join({ kind: "token", id: "member" })).toBe(page);
		// An account that was deleted while its session was open.
		expect(await join({ kind: "user", id: "gone" })).toBe(page);
		expect(await join(READER)).toBe(page);
		expect(await join(MEMBER, "no-id")).toBe(joinPage("no-id"));
		expect(await join(MEMBER, P2)).toBe(joinPage(P2));
	});

	it("leads everybody into the same Jitsi room, which its URL does not give away", async () => {
		await start(JITSI);
		const url = new URL(await join(MEMBER));
		expect(url.origin).toBe("https://meet.example.org");
		expect(url.pathname).toMatch(/^\/tingbok-[0-9a-f]{32}$/);
		expect(url.search).toBe("");
		expect(await join(EDITOR)).toBe(url.href);
	});

	it("makes whoever may edit the protocol a moderator, and tells the server no more than a name", async () => {
		await start(TOKENS);
		const personOf = async (actor: Actor) =>
			(
				decodeJwt(new URL(await join(actor)).searchParams.get("jwt")!)[
					"context"
				] as { user: Record<string, string> }
			).user;
		expect(await personOf(EDITOR)).toEqual({
			id: expect.stringMatching(/^[0-9a-f]{32}$/),
			name: "Eda Editor",
			moderator: "true",
			affiliation: "owner",
		});
		expect(await personOf(MEMBER)).toMatchObject({
			name: "Mia Member",
			moderator: "false",
		});
	});

	it("opens a BigBlueButton room once for people who join together, under a name without the title", async () => {
		await start(await startBbb(), [meeting({ title: "Secret merger" })]);
		const [first, second] = await Promise.all([join(MEMBER), join(EDITOR)]);
		expect(bbb!.calls.map(({ call }) => call)).toEqual(["create"]);
		const [[id, room]] = [...bbb!.rooms] as [[string, Record<string, string>]];
		expect(room["name"]).toMatch(/^Board \d{4}-\d\d-\d\d$/);
		expect(room["logoutURL"]).toBe(`${BASE}/protocols/board-1`);
		for (const url of [first, second]) {
			await expect((await fetch(url)).text()).resolves.toContain("SUCCESS");
		}
		expect(
			bbb!.calls
				.slice(1)
				.map(({ params }) => [
					params["meetingID"],
					params["fullName"],
					params["role"],
				]),
		).toEqual([
			[id, "Mia Member", "VIEWER"],
			[id, "Eda Editor", "MODERATOR"],
		]);
		// Neither the title nor any internal text ever reaches the video server.
		const sent = JSON.stringify(bbb!.calls);
		for (const hidden of [...ALL_INTERNAL_MARKERS, "Secret merger"]) {
			expect(sent).not.toContain(hidden);
		}
	});

	it("comes back to the join page when the server fails, until the settings are saved again", async () => {
		const settings = await startBbb();
		await start(settings);
		bbb!.mode = "refuse";
		const failed = joinPage(P1, true);
		expect(await join()).toBe(failed);
		expect(host!.logs.filter(({ level }) => level === "warn")).toEqual([
			expect.objectContaining({
				details: {
					protocolId: P1,
					reason:
						"BigBlueButton did not open the room: HTTP 200, checksumError",
				},
			}),
		]);
		expect(JSON.stringify(host!.logs)).not.toContain("the-bbb-secret");
		// Whoever comes next is not kept waiting by a server that is down.
		bbb!.mode = "ok";
		expect(await join()).toBe(failed);
		expect(bbb!.calls).toHaveLength(1);
		await run(
			"saveTypeSettings",
			{ ...FORM, ...settings, typeId: BOARD },
			EDITOR,
		);
		expect(await join()).toContain("/api/join?");
	});
});

const FORM = {
	typeId: BOARD,
	provider: "none",
	openMinutes: 15,
	jitsiUrl: "",
	jitsiAppId: "",
	jitsiSecret: "",
	bbbUrl: "",
	bbbSecret: "",
};

describe("the settings of a meeting type", () => {
	it("never leave the server with a secret, and an empty secret keeps the stored one", async () => {
		await start(TOKENS);
		const read = () => run("typeSettings", { typeId: BOARD }, EDITOR);
		expect(await read()).toEqual({
			provider: "jitsi",
			services: [],
			openMinutes: 15,
			jitsiUrl: "https://meet.example.org",
			jitsiAppId: "app",
			jitsiSecretStored: true,
			bbbUrl: "",
			bbbSecretStored: false,
		});
		const form = { ...FORM, ...TOKENS, jitsiSecret: "", openMinutes: 30 };
		expect(await run("saveTypeSettings", form, EDITOR)).toEqual({});
		expect(await read()).toMatchObject({
			openMinutes: 30,
			jitsiSecretStored: true,
		});
		expect(await join()).toContain("jwt=");
	});

	it("are stored only when the form is complete", async () => {
		await start({});
		const form = { ...FORM, provider: "jitsi" };
		expect(await run("saveTypeSettings", form, EDITOR)).toEqual({
			problem: "jitsi-url",
		});
		expect(await urlOf()).toBeUndefined();
	});
});

describe("a video service of another plugin", () => {
	const CHOSEN = { provider: "example:talk/rooms" };

	it("opens the rooms and leads into them, for the person who joins", async () => {
		const open = vi.fn(async () => {});
		const joinUrl = vi.fn(async () => "https://talk.example.org/in");
		await start(CHOSEN, undefined, { more: [talk({ open, joinUrl })] });
		expect(await urlOf()).toBe(
			`${BASE}/api/v1/plugins/tingbok/online-meetings/join/${P1}`,
		);
		expect(await status()).toMatchObject({ state: "open" });
		expect(await join(EDITOR)).toBe("https://talk.example.org/in");
		const room = {
			id: expect.stringMatching(/^tingbok-[0-9a-f]{32}$/),
			name: expect.stringMatching(/^Board \d{4}-\d\d-\d\d$/),
			leaveUrl: `${BASE}/protocols/board-1`,
			failedUrl: `${BASE}${joinPage(P1, true)}`,
			protocolId: P1,
			typeId: BOARD,
		};
		expect(open).toHaveBeenCalledExactlyOnceWith(room);
		expect(joinUrl).toHaveBeenCalledExactlyOnceWith(
			room,
			{
				id: expect.stringMatching(/^[0-9a-f]{32}$/),
				name: "Eda Editor",
				moderator: true,
				userId: "editor",
			},
			{
				now: expect.any(Temporal.Instant),
				opens: expect.any(Temporal.Instant),
				closes: expect.any(Temporal.Instant),
			},
		);
	});

	it("is offered to whoever sets a meeting type up, and only a known one is stored", async () => {
		await start({}, undefined, { more: [talk()] });
		expect(await run("typeSettings", { typeId: BOARD }, EDITOR)).toMatchObject({
			provider: "none",
			services: [{ key: "example:talk/rooms", label: "Talk rooms" }],
		});
		const save = (provider: string) =>
			run("saveTypeSettings", { ...FORM, provider }, EDITOR);
		expect(await save("example:gone/rooms")).toEqual({ problem: "provider" });
		expect(await save("example:talk/rooms")).toEqual({});
		expect(await join()).toMatch(/^https:\/\/talk\.example\.org\/tingbok-/);
	});

	it("gives a meeting no room while it is not ready for the type, or its plugin is off", async () => {
		const isReady = vi.fn(() => false);
		await start(CHOSEN, undefined, { more: [talk({ isReady })] });
		expect(await urlOf()).toBeUndefined();
		expect(await status()).toEqual({ state: "none" });
		expect(isReady).toHaveBeenCalledWith(BOARD);
		isReady.mockReturnValue(true);
		expect(await status()).toMatchObject({ state: "open" });
		await host!.close();

		// Nothing is left to choose from, but the setting stays, and no other server takes over.
		await start({ ...JITSI, ...CHOSEN });
		expect(await urlOf()).toBeUndefined();
		expect(await status()).toEqual({ state: "none" });
		expect(await join()).toBe(joinPage(P1));
		expect(await run("typeSettings", { typeId: BOARD }, EDITOR)).toMatchObject({
			...CHOSEN,
			services: [],
		});
	});

	it("leads back to the join page when it gives no link", async () => {
		const joinUrl = () => Promise.reject(new Error("no seat left"));
		const joined: unknown[] = [];
		await start(CHOSEN, undefined, {
			more: [talk({ joinUrl }), listener(joined)],
		});
		await forgetEarlier(joined);
		expect(await join()).toBe(joinPage(P1, true));
		expect(host!.logs.filter(({ level }) => level === "warn")).toEqual([
			expect.objectContaining({
				details: { protocolId: P1, reason: "no seat left" },
			}),
		]);
		await host!.deliverEvents();
		expect(joined).toEqual([]);
	});
});

describe("what other plugins get", () => {
	it("is an event for each person who was sent into the room", async () => {
		const joined: unknown[] = [];
		const protocols = [meeting(), meeting({ id: P2, date: inMinutes(60) })];
		await start(JITSI, protocols, { more: [listener(joined)] });
		await forgetEarlier(joined);
		await join(EDITOR);
		await join(MEMBER);
		await join(READER);
		await join(MEMBER, P2);
		await join({ kind: "anonymous" });
		await host!.deliverEvents();
		const event = { protocolId: P1, typeId: BOARD };
		expect(joined).toEqual([
			{ ...event, userId: "editor", moderator: true },
			{ ...event, userId: "member", moderator: false },
		]);
	});

	it("is the room of a meeting, for whoever they act for", async () => {
		await start(JITSI);
		const { roomOf } = host!.exportsOf(ID) as OnlineMeetingsExports;
		expect(await roomOf(P1)).toMatchObject({ state: "open", slug: "board-1" });
		expect(await roomOf(P2)).toEqual({ state: "none" });
	});
});

describe("the key the rooms are named with", () => {
	it("is made once, and again when the instance can no longer open it", async () => {
		await start({});
		const db = host!.db(ID);
		const secrets = {
			seal: (text: string, scope: string) => `${scope}:${text}`,
			open: (sealed: string, scope: string) => {
				if (!sealed.startsWith(`${scope}:`)) throw new Error("another key");
				return sealed.slice(scope.length + 1);
			},
		};
		await db.delete(roomKey);
		const [key, other] = await Promise.all([
			readRoomKey(db, secrets),
			readRoomKey(db, secrets),
		]);
		expect(key).toHaveLength(43);
		expect(other).toBe(key);
		expect(await readRoomKey(db, secrets)).toBe(key);

		await db.update(roomKey).set({ sealed: "sealed with a lost key" });
		const next = await readRoomKey(db, secrets);
		expect(next).toHaveLength(43);
		expect(next).not.toBe(key);
		expect(await readRoomKey(db, secrets)).toBe(next);
		expect(await db.select().from(roomKey)).toHaveLength(1);
	});
});
