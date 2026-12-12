import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import { createTemplate } from "#lib/server/pdf/templates.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { load as loadEditor } from "./[id]/+page.server.ts";
import { load as loadList } from "./+page.server.ts";

vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const { migrateDatabase } = await import("#lib/server/db/migrate.ts");
await migrateDatabase(config.db);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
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
	session: { id: "s-1" },
};
const member = {
	user: { ...admin.user, id: "u-2", groups: new Set(["member"]) },
	session: { id: "s-2" },
};

async function outcome(fn: () => unknown) {
	try {
		return { value: await fn() };
	} catch (error) {
		if (isHttpError(error)) return { status: error.status };
		if (isRedirect(error)) return { redirect: error.location };
		throw error;
	}
}

const url = (path: string, query = "") =>
	new URL(`http://localhost/admin/templates${path}${query}`);

describe("the template list", () => {
	it("is for admins, and sends visitors to the login", async () => {
		expect(
			await outcome(() => loadList({ locals: {}, url: url("") } as never)),
		).toMatchObject({ redirect: expect.stringContaining("/login") });
		expect(
			await outcome(() => loadList({ locals: member, url: url("") } as never)),
		).toEqual({ status: 403 });
	});

	it("lists the templates with their versions and the types that use them", async () => {
		await db().insert(meetingType).values({ name: "Board", shortName: "BRD" });
		const id = await db().transaction((tx) =>
			createTemplate(
				tx,
				{ name: "Letterhead" },
				{
					actor: { kind: "system" },
					request: {},
					clock: () => Temporal.Now.instant(),
				},
			),
		);
		await db().update(meetingType).set({ templateId: id });
		const { value } = (await outcome(() =>
			loadList({ locals: admin, url: url("", "?deleted=1") } as never),
		)) as { value: { templates: unknown[]; deleted: boolean } };
		expect(value.deleted).toBe(true);
		expect(value.templates).toEqual([
			{
				id,
				name: "Letterhead",
				version: expect.any(Number),
				usedBy: ["Board"],
			},
		]);
	});
});

describe("the template editor", () => {
	it("is for admins and answers 404 for a missing or malformed id", async () => {
		const call = (locals: object, id: string, query = "") =>
			outcome(() =>
				loadEditor({
					locals,
					params: { id },
					url: url(`/${id}`, query),
				} as never),
			);
		expect(await call({}, "x")).toMatchObject({
			redirect: expect.stringContaining("/login"),
		});
		expect(await call(member, "x")).toEqual({ status: 403 });
		expect(await call(admin, "not-a-uuid")).toEqual({ status: 404 });
		expect(await call(admin, "00000000-0000-4000-8000-000000000009")).toEqual({
			status: 404,
		});
		const row = (await db().query.pdfTemplate.findFirst())!;
		const { value } = (await call(admin, row.id, "?saved=1")) as {
			value: Record<string, unknown>;
		};
		expect(value).toMatchObject({
			id: row.id,
			name: "Letterhead",
			versions: 1,
			assets: [],
			saved: true,
			reset: false,
		});
		expect(
			((await call(admin, row.id, "?reset=1")) as { value: { reset: boolean } })
				.value.reset,
		).toBe(true);
	});
});
