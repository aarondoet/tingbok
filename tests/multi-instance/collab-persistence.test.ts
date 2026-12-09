import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { kill, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The collaboration log on two instances: an update appended on one is read on the other, the
 * other hears the bus message of its commit, and the log outlives the instance that wrote it.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
});

// raw-sql: a meeting type and a planned protocol, the parents of the log.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id)
	VALUES (${`collab-${randomUUID().slice(0, 8)}-2026-12-10`}, ${type!.id as string})
	RETURNING id`;
const protocolId = protocol!.id as string;

async function call<T>(url: string, query: Record<string, string>): Promise<T> {
	const response = await fetch(
		`${url}/test/collab?${new URLSearchParams(query)}`,
	);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

const append = (url: string, text: string) =>
	call<{ id: number }>(url, { op: "append", protocol: protocolId, text });
const read = (url: string) =>
	call<{ text: string; upToId: number }>(url, {
		op: "read",
		protocol: protocolId,
	});
const received = (url: string) =>
	call<{ heard: string[] }>(url, { op: "received" });

it("reads an update appended on another instance and hears its bus message", async () => {
	// The first call on each instance starts its listener on `collab`.
	await received(a!.url);
	await received(b!.url);

	const { id } = await append(a!.url, "hello ");
	let seenByB: { text: string; upToId: number } | undefined;
	await until(async () => {
		const result = await read(b!.url);
		if (result.text !== "hello ") return false;
		seenByB = result;
		return true;
	});
	expect(seenByB?.upToId).toBe(id);
	await until(async () => {
		const { heard } = await received(b!.url);
		return heard.includes(`${protocolId}:${id}`);
	});
});

it("keeps the acknowledged updates when the instance that wrote them is killed", async () => {
	const { id } = await append(b!.url, "world");
	await kill(b!, "SIGKILL");

	const seenByA = await read(a!.url);
	expect(seenByA.upToId).toBe(id);
	// Independent edits at the same place may merge in either order; both must be there.
	expect(seenByA.text).toContain("hello ");
	expect(seenByA.text).toContain("world");
});
