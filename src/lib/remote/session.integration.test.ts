import { isHttpError } from "@sveltejs/kit";
import * as v from "valibot";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import {
	callRemote,
	submitForm,
} from "../../../tests/helpers/remote-functions.ts";
import type { SessionSummary } from "#lib/server/auth/sessions.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { endOtherSessions, sessions } from "./session.remote.ts";
import { EndOtherSessions } from "./session.schema.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

// raw-sql: two users with sessions that expire long after the tests run.
const [ida, max] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Ida', 'ida@example.org', 'de'), ('Max', 'max@example.org', 'en')
	RETURNING id`;
const [here, phone, maxs] = await database.sql`
	INSERT INTO session (user_id, token, created_at, expires_at) VALUES
		(${ida!.id}, 'here', '2026-12-01T08:00:00Z', '2099-01-01T00:00:00Z'),
		(${ida!.id}, 'phone', '2026-12-02T08:00:00Z', '2099-01-01T00:00:00Z'),
		(${max!.id}, 'max', '2026-12-02T08:00:00Z', '2099-01-01T00:00:00Z')
	RETURNING id`;

const signedIn = {
	user: {
		id: ida!.id as string,
		name: "Ida",
		email: "ida@example.org",
		locale: "de",
		groups: new Set<string>(),
	},
	session: { id: here!.id as string },
};

async function typedError(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		if (isHttpError(error)) return error.body;
		throw error;
	}
	throw new Error("expected a typed error");
}

const ids = async () =>
	(
		await callRemote<SessionSummary[]>(sessions, undefined, {
			locals: signedIn,
		})
	).map((s) => s.id);

describe("EndOtherSessions", () => {
	it("has no fields", () => {
		expect(v.parse(EndOtherSessions, {})).toEqual({});
		expect(v.parse(EndOtherSessions, { extra: "x" })).toEqual({});
	});
});

describe("sessions", () => {
	it("lists the signed-in user's own sessions, the current one first", async () => {
		const listed = await callRemote<SessionSummary[]>(sessions, undefined, {
			locals: signedIn,
		});
		expect(listed.map(({ id, current }) => ({ id, current }))).toEqual([
			{ id: here!.id, current: true },
			{ id: phone!.id, current: false },
		]);
	});

	it("answers an anonymous visitor with the typed error unauthenticated", async () => {
		expect(await typedError(callRemote(sessions))).toEqual({
			status: 401,
			code: "unauthenticated",
			message: "Sign in to do this.",
		});
	});

	it("takes no input", async () => {
		expect(
			await typedError(callRemote(sessions, "x", { locals: signedIn })),
		).toEqual({ status: 400, message: "Bad Request" });
	});
});

describe("endOtherSessions", () => {
	it("refuses an anonymous visitor and ends nothing", async () => {
		expect(await typedError(submitForm(endOtherSessions, {}))).toMatchObject({
			status: 401,
			code: "unauthenticated",
		});
		expect(await ids()).toEqual([here!.id, phone!.id]);
	});

	it("signs the user out everywhere else and keeps this session and other users' sessions", async () => {
		expect(
			await submitForm(endOtherSessions, {}, { locals: signedIn }),
		).toEqual({ result: { ended: 1 } });
		expect(await ids()).toEqual([here!.id]);
		expect(
			(await db().query.session.findMany({ columns: { id: true } })).map(
				(s) => s.id,
			),
		).toContain(maxs!.id);
		expect(
			await db().query.auditLog.findFirst({
				where: { action: "core:session.ended-others" },
			}),
		).toMatchObject({
			actorId: ida!.id,
			ip: "192.0.2.1",
			userAgent: "Vitest",
			metadata: { keptSessionId: here!.id, endedSessionIds: [phone!.id] },
		});
	});
});
