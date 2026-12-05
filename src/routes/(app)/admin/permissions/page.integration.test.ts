import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { startDatabase, stopDatabase } from "#lib/server/db/index.ts";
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
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

const url = new URL("http://localhost/admin/permissions");

describe("the permissions overview's data", () => {
	it("sends anonymous visitors to sign in and back here", async () => {
		let thrown: unknown;
		try {
			await load({ locals: {}, url } as never);
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location: "/login?redirect=%2Fadmin%2Fpermissions",
		});
	});

	it("refuses signed-in members who may not read the overview", async () => {
		let thrown: unknown;
		try {
			await load({
				locals: {
					user: {
						id: "u-2",
						name: "Max",
						email: "max@example.org",
						locale: "en",
						groups: new Set(["member"]),
					},
					session: { id: "s-2" },
				} as never,
				url,
			} as never);
		} catch (error) {
			thrown = error;
		}
		expect(isHttpError(thrown)).toBe(true);
		expect(thrown).toMatchObject({ status: 403 });
	});

	it("gives an admin the overview", async () => {
		const data = (await load({
			locals: {
				user: {
					id: "u-1",
					name: "Ada",
					email: "ada@example.org",
					locale: "en",
					groups: new Set([config.auth.groups.adminGroup]),
				},
				session: { id: "s-1" },
			} as never,
			url,
		} as never)) as { overview: { permissions: { id: string }[] } };
		expect(data.overview.permissions.map((p) => p.id)).toContain(
			"core:permission.read",
		);
	});
});
