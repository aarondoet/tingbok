/*
 * The protocol create form: who may call it, the field issues, and the redirect to the new protocol's
 * page after the commit.
 */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import { startStorage, stopStorage } from "../server/storage/index.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType, user } from "../server/db/schema/index.ts";
import { replaceAccessLists } from "../server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { compile, create, reopen, start } from "./protocols.remote.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	// The creator column is a foreign key, so the signed-in editor needs an account row.
	await db().insert(user).values({
		id: editor.user.id,
		name: editor.user.name,
		email: editor.user.email,
		locale: "en",
	});
});
afterAll(async () => {
	stopPermissions();
	await stopJobs();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

const editor = {
	user: {
		id: "00000000-0000-4000-8000-0000000000e1",
		name: "Edith",
		email: "edith@example.org",
		locale: "en",
		groups: new Set(["editors"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000e2" },
	i18n: { locale: "en" },
};
const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000b1",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
	i18n: { locale: "en" },
};

/** A type whose editorial level is the `editors` group. */
async function editorialType(shortName: string): Promise<string> {
	const [row] = await db()
		.insert(meetingType)
		.values({
			name: `Type ${shortName}`,
			shortName,
			defaultStartTime: null,
		})
		.returning({ id: meetingType.id });
	await db().transaction((tx) =>
		replaceAccessLists(
			tx,
			row!.id,
			{ public: [], internal: [], editorial: ["editors"], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	return row!.id;
}

async function refusalOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown))
			return { status: thrown.status, code: thrown.body.code };
		throw thrown;
	}
	throw new Error("The call was not refused");
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		throw thrown;
	}
	throw new Error("The call did not redirect");
}

describe("the create protocol form", () => {
	it("refuses a member who may not create protocols of the type", async () => {
		const typeId = await editorialType("Ftype");
		expect(
			await refusalOf(
				submitForm(
					create,
					{ typeId, date: "2026-12-24", startNow: false },
					{
						locals: member as never,
					},
				),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});

	it("reports a date that is not a calendar date as a field problem", async () => {
		const typeId = await editorialType("Fdate");
		const outcome = await submitForm(
			create,
			{ typeId, date: "2026-02-31", startNow: false },
			{ locals: editor as never },
		);
		expect(outcome.issues).toEqual([
			{ message: "Enter a real date as YYYY-MM-DD.", path: ["date"] },
		]);
	});

	it("creates the protocol and redirects to its page", async () => {
		const typeId = await editorialType("Board");
		const location = await redirectOf(
			submitForm(
				create,
				{ typeId, date: "2026-12-24", startNow: false },
				{ locals: editor as never },
			),
		);
		expect(location).toBe("/protocols/board-2026-12-24");
		const row = await db().query.protocol.findFirst({
			where: { slug: "board-2026-12-24" },
		});
		expect(row?.status).toBe("planned");
	});

	it("starts the protocol in progress when the meeting starts now", async () => {
		const typeId = await editorialType("Now");
		await redirectOf(
			submitForm(
				create,
				{ typeId, date: "2026-12-24", startNow: true },
				{ locals: editor as never },
			),
		);
		const row = await db().query.protocol.findFirst({
			where: { slug: "now-2026-12-24" },
		});
		expect(row?.status).toBe("in-progress");
	});

	it("answers an anonymous visitor with unauthenticated", async () => {
		expect(
			await refusalOf(
				submitForm(
					create,
					{
						typeId: "00000000-0000-4000-8000-0000000000c1",
						date: "2026-12-24",
						startNow: false,
					},
					{},
				),
			),
		).toEqual({ status: 401, code: "unauthenticated" });
	});
});

describe("the lifecycle forms", () => {
	async function planned(shortName: string) {
		const typeId = await editorialType(shortName);
		const location = await redirectOf(
			submitForm(
				create,
				{ typeId, date: "2026-12-24", startNow: false },
				{ locals: editor as never },
			),
		);
		const row = await db().query.protocol.findFirst({
			where: { slug: location.replace("/protocols/", "") },
		});
		return row!;
	}
	const call = (form: typeof start, protocolId: string, version?: string) =>
		submitForm(
			form,
			{ protocolId, ...(version ? { version } : {}) },
			{ locals: editor as never },
		);

	it("starts, compiles and reopens, redirecting to the page each time", async () => {
		const row = await planned("Life");
		const page = `/protocols/${row.slug}`;
		expect(await redirectOf(call(start, row.id, "1"))).toBe(page);
		expect(await redirectOf(call(compile, row.id))).toBe(page);
		const drafted = await db().query.protocol.findFirst({
			where: { id: row.id },
		});
		expect(drafted?.status).toBe("draft");
		expect(drafted?.draftedAt).not.toBeNull();
		expect(await redirectOf(call(compile, row.id))).toBe(page);
		expect(await redirectOf(call(reopen, row.id))).toBe(page);
		expect(
			(await db().query.protocol.findFirst({ where: { id: row.id } }))?.status,
		).toBe("in-progress");
	});

	it("refuses a transition the lifecycle does not allow and a stale version", async () => {
		const row = await planned("Bad");
		expect(await refusalOf(call(reopen, row.id))).toEqual({
			status: 409,
			code: "invalid-transition",
		});
		expect(await refusalOf(call(start, row.id, "9"))).toEqual({
			status: 409,
			code: "protocol-changed",
		});
	});

	it("refuses an unknown protocol and a member without edit permission", async () => {
		expect(
			await refusalOf(call(start, "00000000-0000-4000-8000-0000000000aa")),
		).toEqual({ status: 404, code: "protocol-not-found" });
		const row = await planned("Mem");
		expect(
			await refusalOf(
				submitForm(start, { protocolId: row.id }, { locals: member as never }),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});
});
