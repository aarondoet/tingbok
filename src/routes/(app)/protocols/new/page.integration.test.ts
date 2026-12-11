import { isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { load } from "./+page.server.ts";
import { noHooks } from "../../../../../tests/helpers/hooks.ts";

vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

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

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	const [open, readOnly] = await db()
		.insert(meetingType)
		.values([
			{ name: "Editable board", shortName: "Eboard" },
			{ name: "Read-only board", shortName: "Robard" },
		])
		.returning({ id: meetingType.id });
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			open!.id,
			{ public: [], internal: [], editorial: ["editors"], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			readOnly!.id,
			{ public: [], internal: [], editorial: ["board"], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

describe("the new protocol page", () => {
	it("sends an anonymous visitor to sign in", async () => {
		try {
			await load({
				locals: { i18n: { locale: "en" } },
				url: new URL("http://localhost/protocols/new"),
			} as never);
			throw new Error("not redirected");
		} catch (thrown) {
			expect(isRedirect(thrown)).toBe(true);
			expect((thrown as { location: string }).location).toBe(
				loginPath("/protocols/new"),
			);
		}
	});

	it("offers only the meeting types the reader may create protocols of", async () => {
		const data = (await load({
			locals: editor,
			url: new URL("http://localhost/protocols/new"),
		} as never))!;
		expect(
			data.types.map((type: { shortName: string }) => type.shortName),
		).toEqual(["Eboard"]);
	});
});
