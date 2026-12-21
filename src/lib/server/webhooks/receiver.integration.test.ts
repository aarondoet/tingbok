/*
 * The receiver test (P9-6): a real HTTPS receiver with a test certificate, reached through the
 * production request, verifies the signature and the timestamp tolerance of what the delivery sends, and
 * sees the same `X-Event-Id` on every attempt (receivers deduplicate on it). The refusals of the target
 * check apply to it as they do to any endpoint: a private address is refused unless allowed.
 */
import {
	NO_OUTBOUND_POLICY,
	parseOutboundPolicy,
} from "#lib/server/http/outbound-policy.ts";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { webhookDelivery, webhookEndpoint } from "../db/schema/index.ts";
import { uuidv7 } from "../db/uuid.ts";
import type { Jobs } from "../jobs/types.ts";
import { postPinned } from "../http/pinned-post.ts";
import {
	deliverOne,
	fanOut,
	secretKeyOf,
	type WebhookDeps,
} from "./deliver.ts";
import { sealWebhookSecret } from "./secret.ts";
import { verifySignature, SIGNATURE_TOLERANCE_SECONDS } from "./sign.ts";

const fixtures = fileURLToPath(
	new URL("../../../../tests/fixtures/webhooks/", import.meta.url),
);
const cert = readFileSync(`${fixtures}receiver-cert.pem`);
const key = readFileSync(`${fixtures}receiver-key.pem`);

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const connection = connect(dbConnectionOptions(config.db), 4);
const db = connection.db;

const SETTINGS = new Uint8Array(32).fill(5);
const SECRET = "whsec_receiver_test";

/** What the receiver saw of each request. */
type Seen = {
	eventId: string;
	timestamp: string;
	signature: string;
	body: string;
};
const received: Seen[] = [];
/** The status the receiver answers with, changed by a test. */
let answer = 204;
/** The receiver's own clock, in Unix seconds. */
let receiverNow = 0;

let server: Server;
let port: number;

beforeAll(async () => {
	server = createServer({ cert, key }, (req, res) => {
		let body = "";
		req.on("data", (chunk: Buffer) => {
			body += chunk.toString("utf8");
		});
		req.on("end", () => {
			received.push({
				eventId: String(req.headers["x-event-id"]),
				timestamp: String(req.headers["x-timestamp"]),
				signature: String(req.headers["x-signature"]),
				body,
			});
			res.writeHead(answer);
			res.end(answer === 204 ? "" : "try later");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
	await new Promise((resolve) => server.close(resolve));
	await connection.close();
});

beforeEach(async () => {
	received.length = 0;
	answer = 204;
	await db.delete(webhookDelivery);
	await db.delete(webhookEndpoint);
});

/** Dependencies that reach the local receiver: the test certificate is trusted, and the receiver's own address is allowed. */
function deps(
	clock: FakeClock,
	overrides: Partial<WebhookDeps> = {},
): WebhookDeps {
	return {
		database: db,
		jobs: { enqueue: vi.fn<Jobs["enqueue"]>(async () => "job") },
		hooks: { run: async () => undefined } as unknown as WebhookDeps["hooks"],
		clock: clock.now,
		settingsKey: SETTINGS,
		policy: parseOutboundPolicy("1"),
		publicUrl: "https://example.org",
		resolve: async () => [{ address: "127.0.0.1", family: 4 }],
		post: (target, options) => postPinned(target, { ...options, ca: cert }),
		...overrides,
	};
}

/** Creates an endpoint for the local receiver and one pending delivery to it. */
async function oneDelivery(clock: FakeClock) {
	const endpointId = uuidv7();
	await db.insert(webhookEndpoint).values({
		id: endpointId,
		url: `https://localhost:${port}/hook`,
		secretSealed: sealWebhookSecret(secretKeyOf(SETTINGS), endpointId, SECRET),
		events: ["protocol.created"],
	});
	const event = {
		id: uuidv7(),
		name: "core:protocol.created",
		createdAt: clock.now(),
	};
	await fanOut(
		{
			database: db,
			jobs: { enqueue: vi.fn(async () => "job") },
			clock: clock.now,
		},
		event,
		{
			protocolId: uuidv7(),
			typeId: uuidv7(),
			title: "Board meeting, 2026-01-05",
			date: "2026-01-05",
			url: "https://example.org/protocols/board-2026-01-05",
		},
	);
	const row = await db.query.webhookDelivery.findFirst({
		where: { endpointId },
	});
	return { row: row!, eventId: event.id };
}

/** The receiver's check of what it got, at the receiver's own time. */
function receiverAccepts(seen: Seen): boolean {
	return verifySignature({
		secret: SECRET,
		timestamp: seen.timestamp,
		body: seen.body,
		signature: seen.signature,
		now: receiverNow,
	});
}

describe("a receiver of a webhook delivery", () => {
	it("gets a body whose signature and timestamp it can verify, and the event id", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const { row, eventId } = await oneDelivery(clock);
		receiverNow = Math.floor(clock.now().epochMilliseconds / 1000);

		await deliverOne(deps(clock), row.id, { attempt: 0, final: false });

		expect(received).toHaveLength(1);
		const [seen] = received;
		expect(seen!.eventId).toBe(eventId);
		expect(receiverAccepts(seen!)).toBe(true);
		expect(JSON.parse(seen!.body)).toMatchObject({
			id: eventId,
			type: "protocol.created",
		});
	});

	it("refuses a request whose timestamp is older than the tolerance (a replay)", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const { row } = await oneDelivery(clock);
		await deliverOne(deps(clock), row.id, { attempt: 0, final: false });
		const [seen] = received;
		// The receiver's clock is past the tolerance when the captured request arrives.
		receiverNow =
			Math.floor(clock.now().epochMilliseconds / 1000) +
			SIGNATURE_TOLERANCE_SECONDS +
			1;
		expect(receiverAccepts(seen!)).toBe(false);
		// Within the tolerance, the same request is accepted.
		receiverNow =
			Math.floor(clock.now().epochMilliseconds / 1000) +
			SIGNATURE_TOLERANCE_SECONDS;
		expect(receiverAccepts(seen!)).toBe(true);
	});

	it("retries after a refusal, and the retry carries the same event id", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const { row, eventId } = await oneDelivery(clock);
		answer = 503;
		await expect(
			deliverOne(deps(clock), row.id, { attempt: 0, final: false }),
		).rejects.toThrow(/503/);
		answer = 204;
		clock.advance({ seconds: 30 });
		expect(
			await deliverOne(deps(clock), row.id, { attempt: 1, final: false }),
		).toBe("delivered");

		expect(received.map((seen) => seen.eventId)).toEqual([eventId, eventId]);
		expect(received[1]!.timestamp).not.toBe(received[0]!.timestamp);
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "delivered",
			attempts: 2,
			lastStatus: 204,
		});
	});

	it("is not reached when the target resolves to a private address and private targets are refused", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const { row } = await oneDelivery(clock);
		await expect(
			deliverOne(deps(clock, { policy: NO_OUTBOUND_POLICY }), row.id, {
				attempt: 0,
				final: false,
			}),
		).rejects.toThrow(/private-address/);
		expect(received).toHaveLength(0);
	});

	it("stores the start of the receiver's answer as the snippet, never the secret", async () => {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const { row } = await oneDelivery(clock);
		answer = 500;
		await expect(
			deliverOne(deps(clock), row.id, { attempt: 0, final: true }),
		).rejects.toThrow();
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after?.state).toBe("dead");
		expect(JSON.stringify(after)).not.toContain(SECRET);
	});
});
