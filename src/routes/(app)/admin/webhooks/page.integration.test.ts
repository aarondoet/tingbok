import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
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

// raw-sql: an administrator and a member, as better-auth writes the user rows.
const [ada, max] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Ada', 'ada.page@example.org', 'en'), ('Max', 'max.page@example.org', 'en')
	RETURNING id`;

const user = (id: string, email: string, group: string) => ({
	user: { id, name: email, email, locale: "en", groups: new Set([group]) },
	session: { id: `session-${group}` },
});

describe("the webhooks page's load", () => {
	it("sends an anonymous visitor to sign in", async () => {
		await expect(
			load({
				locals: { user: undefined } as never,
				url: new URL("https://example.org/admin/webhooks"),
			} as never),
		).rejects.toMatchObject({ status: 303 });
	});

	it("refuses a signed-in member, and lets an administrator in", async () => {
		await expect(
			load({
				locals: user(max!.id, "max.page@example.org", "member") as never,
				url: new URL("https://example.org/admin/webhooks"),
			} as never),
		).rejects.toMatchObject({ status: 403 });
		const admin = await load({
			locals: user(ada!.id, "ada.page@example.org", "admin") as never,
			url: new URL("https://example.org/admin/webhooks"),
		} as never);
		expect(admin).toEqual({});
	});
});
