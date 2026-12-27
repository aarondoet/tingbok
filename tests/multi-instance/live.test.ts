import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, afterEach, expect, it } from "vitest";
import WebSocket from "ws";
import { CLOSE } from "#lib/server/ws/close.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import {
	type Instance,
	kill,
	restart,
	startInstances,
	until,
} from "./harness.ts";
import { mockUser, PUBLIC_URL, signIn } from "./session.ts";

/*
 * The live channel on two instances (ADR 0086), through real WebSockets: a change that a plugin reports on one
 * instance reaches the pages of the other, the limit on new connections is one for both, and a connection ends with
 * the session behind it. The plugin is the example plugin, whose inbox tells the users who may read it.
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
	// Shorter than the heartbeat of a live connection, so that each beat asks the provider.
	GROUPS_REFRESH_INTERVAL_SECONDS: "15",
	GROUPS_MAX_AGE_SECONDS: "60",
	ADDRESS_HEADER: "X-Forwarded-For",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
})) as [Instance, Instance];

const TOPIC = "example:surface/inbox";

const activated = await fetch(
	`${a.url}/test/plugin-pages?active=example:surface`,
);
expect(activated.status).toBe(200);
await until(async () => {
	const response = await fetch(`${b.url}/test/plugin-pages`);
	const { active } = (await response.json()) as { active: string[] };
	return active.includes("example:surface");
});

const address = () =>
	`198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;

/** Someone signed in on instance A; the session is good on both. */
async function person(name: string, groups: string[]) {
	const id = `live-${randomUUID()}`;
	mockUser(mock, id, { name, email: `${id}@example.org`, groups });
	const cookies = await signIn(mock, id, a, a, address());
	return { id, cookie: cookies.header() };
}

type Page = {
	socket: WebSocket;
	/** The types of the messages that arrived, in order. */
	heard: string[];
	closed: Promise<number>;
};
const pages: Page[] = [];
afterEach(() => {
	for (const page of pages.splice(0)) page.socket.terminate();
});

/** Opens the live connection of a page on `instance`; resolves with it, or with the refusal's status. */
function open(
	instance: Instance,
	headers: Record<string, string>,
): Promise<Page | number> {
	return new Promise((resolve) => {
		const socket = new WebSocket(
			`${instance.url.replace(/^http/, "ws")}/live`,
			{ headers: { origin: PUBLIC_URL, ...headers } },
		);
		const page: Page = {
			socket,
			heard: [],
			closed: new Promise((done) => socket.once("close", (code) => done(code))),
		};
		pages.push(page);
		socket.on("message", (data) => {
			const message = JSON.parse(String(data)) as { type: string };
			page.heard.push(message.type);
		});
		socket.on("open", () => resolve(page));
		socket.on("unexpected-response", (_request, response) =>
			resolve(response.statusCode ?? 0),
		);
		socket.on("error", () => undefined);
	});
}

/** A page on `instance` that asked to listen to the inbox and got its answer. */
async function listening(
	instance: Instance,
	headers: Record<string, string>,
): Promise<Page> {
	const page = await open(instance, headers);
	if (typeof page === "number") throw new Error(`Refused with ${page}`);
	page.socket.send(
		JSON.stringify({ type: "subscribe", id: 1, topic: TOPIC, params: {} }),
	);
	await until(() => page.heard.length > 0);
	return page;
}

/** Puts a message into the inbox through `instance`, as another service would. */
async function deliver(instance: Instance, id = randomUUID()): Promise<void> {
	const body = `message ${id}`;
	const digest = createHash("sha256").update(body).digest("hex");
	const response = await fetch(
		`${instance.url}/api/v1/plugins/example/surface/inbox?id=${id}`,
		{
			method: "POST",
			body,
			headers: {
				"content-type": "text/plain",
				origin: PUBLIC_URL,
				"x-signature": `sha256=${digest}`,
			},
		},
	);
	expect(response.ok).toBe(true);
}

it("tells the pages on both instances about a change made on one", async () => {
	const reader = await person("Ada Admin", ["admin"]);
	const onA = await listening(a, { cookie: reader.cookie });
	const onB = await listening(b, { cookie: reader.cookie });
	expect([onA.heard, onB.heard]).toEqual([["ready"], ["ready"]]);

	await deliver(a);
	await until(() => onA.heard.length > 1 && onB.heard.length > 1);
	await deliver(b);
	await until(() => onA.heard.length > 2 && onB.heard.length > 2);
	const both = ["ready", "changed", "changed"];
	expect([onA.heard, onB.heard]).toEqual([both, both]);
}, 30_000);

it("refuses the topic to those who may not read it, and tells them nothing", async () => {
	const outsider = await person("Otto Outsider", []);
	const signedIn = await listening(b, { cookie: outsider.cookie });
	const visitor = await listening(b, { "x-forwarded-for": address() });
	const reader = await person("Ada Admin", ["admin"]);
	const allowed = await listening(b, { cookie: reader.cookie });
	await deliver(a);
	await until(() => allowed.heard.length > 1);
	expect(signedIn.heard).toEqual(["refused"]);
	expect(visitor.heard).toEqual(["refused"]);
}, 30_000);

it("refuses a page of another site", async () => {
	const reader = await person("Ada Admin", ["admin"]);
	expect(
		await open(b, { cookie: reader.cookie, origin: "https://evil.example" }),
	).toBe(403);
}, 30_000);

it("counts the new connections of an address over both instances", async () => {
	const from = address();
	// The windows are aligned to the clock: begin where this one still has room for every attempt.
	const left = 60_000 - (Temporal.Now.instant().epochMilliseconds % 60_000);
	if (left < 15_000) await new Promise((resolve) => setTimeout(resolve, left));
	const attempts: (Page | number)[] = [];
	for (let round = 0; round < 32; round++) {
		attempts.push(
			...(await Promise.all(
				Array.from({ length: 10 }, (_, index) =>
					open(index % 2 === 0 ? a : b, { "x-forwarded-for": from }),
				),
			)),
		);
	}
	const refused = attempts.filter((result) => typeof result === "number");
	expect(refused).toEqual(Array.from({ length: 20 }, () => 429));
	// Somebody else is not affected.
	expect(await open(a, { "x-forwarded-for": address() })).not.toBe(429);
}, 60_000);

it("closes with going-away when its instance drains; the page can listen elsewhere", async () => {
	const reader = await person("Dora Drain", ["admin"]);
	const onB = await listening(b, { cookie: reader.cookie });
	await kill(b, "SIGTERM");
	expect(await onB.closed).toBe(CLOSE.draining);
	const onA = await listening(a, { cookie: reader.cookie });
	await deliver(a);
	await until(() => onA.heard.length > 1);
	await restart(b);
}, 60_000);

it("ends the connection within a heartbeat once the provider has revoked the user's session", async () => {
	const reader = await person("Vera Revoked", ["admin"]);
	const onB = await listening(b, { cookie: reader.cookie });
	mock.mock.revoke(reader.id);
	expect(await onB.closed).toBe(CLOSE.policy);
}, 60_000);
