import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { load } from "./+page.server.ts";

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

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	startPermissions(config);
});
afterAll(async () => {
	stopPermissions();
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

const url = new URL("http://localhost/meeting-types/new");

describe("the new meeting type page", () => {
	it("sends a visitor who is not signed in to the sign-in page", async () => {
		const thrown = await Promise.resolve(
			load({
				locals: { i18n: { locale: "en" } },
				url,
			} as never),
		).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect((thrown as { location: string }).location).toBe(
			loginPath("/meeting-types/new"),
		);
	});

	it("is refused to a signed-in user who is not an administrator", async () => {
		const thrown = await Promise.resolve(
			load({ locals: member, url } as never),
		).catch((error: unknown) => error);
		expect(isHttpError(thrown) && thrown.status).toBe(403);
	});

	it("opens for an administrator", async () => {
		expect(await load({ locals: admin, url } as never)).toEqual({});
	});
});
