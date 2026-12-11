import { isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { load } from "./+page.server.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));

useLocale("en");

let openId = "";
let privateId = "";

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
	startPermissions(config);
	// "Open" is readable by every signed-in user; "Private" by the chair and the members of the board.
	const [open, closed] = await db()
		.insert(meetingType)
		.values([
			{ name: "Open council", shortName: "Oc" },
			{ name: "Private board", shortName: "Pb" },
		])
		.returning({ id: meetingType.id, name: meetingType.name });
	privateId = closed!.id;
	openId = open!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			closed!.id,
			{ public: ["chair"], internal: [], editorial: [], manage: ["chair"] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

const admin = {
	user: {
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set([config.auth.groups.adminGroup]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000a2" },
	i18n: { locale: "en" },
};
const chair = {
	user: {
		id: "00000000-0000-4000-8000-0000000000c1",
		name: "Cleo",
		email: "cleo@example.org",
		locale: "en",
		groups: new Set(["chair"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000c2" },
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

const url = (query = "") => new URL(`http://localhost/meeting-types${query}`);

/** Loads the list for a signed-in local, as the page does. */
async function listOf(locals: object, query = "") {
	return (await load({ locals, url: url(query) } as never)) as {
		types: { id: string; name: string; canManage: boolean }[];
		canCreate: boolean;
		deleted: boolean;
	};
}

describe("the meeting types list", () => {
	it("sends a visitor who is not signed in to the sign-in page", async () => {
		const thrown = await Promise.resolve(
			load({
				locals: { i18n: { locale: "en" } },
				url: url(),
			} as never),
		).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect((thrown as { location: string }).location).toBe(
			loginPath("/meeting-types"),
		);
	});

	it("lists every type to an administrator, who may create and manage them", async () => {
		const data = await listOf(admin);
		expect(data.canCreate).toBe(true);
		expect(data.types.map((type) => type.name)).toEqual([
			"Open council",
			"Private board",
		]);
		expect(data.types.every((type) => type.canManage)).toBe(true);
	});

	it("lists a type to its chair, who may manage it but not create types", async () => {
		const data = await listOf(chair);
		expect(data.canCreate).toBe(false);
		expect(
			data.types.find((type) => type.name === "Private board"),
		).toMatchObject({
			id: privateId,
			canManage: true,
		});
	});

	it("hides a type whose access list does not include the member, and never offers its settings", async () => {
		const data = await listOf(member);
		expect(data.types.map((type) => type.id)).toEqual([openId]);
		expect(data.types[0]!.canManage).toBe(false);
		expect(data.canCreate).toBe(false);
	});

	it("reports the deletion that the redirect announces", async () => {
		expect((await listOf(admin, "?deleted=1")).deleted).toBe(true);
		expect((await listOf(admin)).deleted).toBe(false);
	});
});
