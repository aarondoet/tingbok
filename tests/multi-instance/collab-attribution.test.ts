import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * Attribution on two instances: an update appended on one instance is attributed by the other, a
 * client that claims another client ID is attributed to its own connection's user, and the attribution
 * of the text survives a compaction that runs on the other instance.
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

// raw-sql: a meeting type, the parent of the protocol, and two users as the authenticated authors.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id)
	VALUES (${`attr-${randomUUID().slice(0, 8)}-2026-12-10`}, ${type!.id as string})
	RETURNING id`;
const protocolId = protocol!.id as string;
const [ada] = await database.sql`
	INSERT INTO "user" (name, email, locale)
	VALUES ('Ada', ${`ada-${randomUUID()}@example.test`}, 'en') RETURNING id`;
const [bob] = await database.sql`
	INSERT INTO "user" (name, email, locale)
	VALUES ('Bob', ${`bob-${randomUUID()}@example.test`}, 'en') RETURNING id`;
const adaId = ada!.id as string;
const bobId = bob!.id as string;

type Segment = {
	text: string;
	author: { kind: string; userId?: string | null };
	at: string | null;
};

async function call<T>(url: string, query: Record<string, string>): Promise<T> {
	const response = await fetch(
		`${url}/test/collab?${new URLSearchParams({ protocol: protocolId, ...query })}`,
	);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

/** Appends `text` as `userId` from the client ID `client`; answers the update id. */
const append = (url: string, text: string, userId: string, client: number) =>
	call<{ id: number }>(url, {
		op: "append",
		text,
		user: userId,
		client: String(client),
	});
const blame = (url: string) =>
	call<{ segments: Segment[] }>(url, { op: "blame" });
const compact = (url: string) =>
	call<{ merged: number }>(url, { op: "compact" });

/** The author of each character, as `character=userId`, so segment boundaries do not matter. */
function characterAuthors(segments: Segment[]): string[] {
	return segments.flatMap((segment) =>
		[...segment.text].map(
			(character) =>
				`${character}=${segment.author.userId ?? segment.author.kind}`,
		),
	);
}

it("attributes text appended on one instance to its user when read through the other", async () => {
	await append(a!.url, "Hello", adaId, 1);
	// The other instance reads the log it did not write.
	const { segments } = await blame(b!.url);
	expect(segments.map((segment) => [segment.text, segment.author])).toEqual([
		["Hello", { kind: "user", userId: adaId }],
	]);
	expect(segments[0]!.at).not.toBeNull();
});

it("attributes a forged client ID to the connection's user on the other instance", async () => {
	// Bob's client claims client ID 1, Ada's, and types from a fresh clock. Only his new ids count.
	await append(b!.url, "xxxxxxxxxx", bobId, 1);
	const { segments } = await blame(a!.url);
	const characters = characterAuthors(segments);
	expect(characters.sort()).toEqual(
		[
			`H=${adaId}`,
			`e=${adaId}`,
			`l=${adaId}`,
			`l=${adaId}`,
			`o=${adaId}`,
			...Array(5).fill(`x=${bobId}`),
		].sort(),
	);
});

it("keeps the attribution after a compaction run on the other instance", async () => {
	const before = (await blame(a!.url)).segments;
	expect(await compact(b!.url)).toMatchObject({ merged: expect.any(Number) });
	const after = (await blame(b!.url)).segments;
	expect(after).toEqual(before);
	// raw-sql: the log rows are gone, the attribution rows are not.
	const [{ rows }] = await database.sql`
		SELECT count(*)::int AS rows FROM document_attribution WHERE protocol_id = ${protocolId}`;
	expect(rows).toBeGreaterThanOrEqual(2);
});
