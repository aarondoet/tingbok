vi.mock("../../../lib/server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType, user } from "#lib/server/db/schema/index.ts";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { load } from "./+page.server.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

let boardId = "";
let privateId = "";

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	await db().insert(user).values({
		id: member.user.id,
		name: member.user.name,
		email: member.user.email,
		locale: "en",
	});
	const [board, closed] = await db()
		.insert(meetingType)
		.values([
			{ name: "List board", shortName: "Lboard" },
			{ name: "Closed board", shortName: "Cboard" },
		])
		.returning({ id: meetingType.id });
	boardId = board!.id;
	privateId = closed!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			privateId,
			{ public: ["chair"], internal: [], editorial: [], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	for (const [typeId, day] of [
		[boardId, "2026-01-05"],
		[boardId, "2026-02-05"],
		[privateId, "2026-03-05"],
	] as const) {
		await transaction((tx) =>
			createProtocol(
				tx,
				{ typeId, date: Temporal.PlainDate.from(day), startNow: false },
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
	}
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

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

/** The list page's data: the load returns nothing for a redirect. */
type ListData = Exclude<Awaited<ReturnType<typeof load>>, void>;

function loadWith(locals: object, query = "") {
	return load({
		locals,
		url: new URL(`http://localhost/protocols${query}`),
	} as never) as Promise<ListData>;
}

describe("the protocol list page", () => {
	it("sends an anonymous visitor to sign in", async () => {
		try {
			await loadWith({ i18n: { locale: "en" } });
			throw new Error("not redirected");
		} catch (thrown) {
			expect(isRedirect(thrown)).toBe(true);
			expect((thrown as { location: string }).location).toBe(
				loginPath("/protocols"),
			);
		}
	});

	it("lists only the protocols the reader may read, newest first, with the types and the create link", async () => {
		const data = await loadWith(member);
		// The closed type is readable by `chair` only, so the member sees the other one.
		expect(data.total).toBe(2);
		expect(data.rows.map((row: { slug: string }) => row.slug)).toEqual([
			"lboard-2026-02-05",
			"lboard-2026-01-05",
		]);
		expect(
			data.types.map((type: { shortName: string }) => type.shortName),
		).toEqual(["Lboard"]);
		expect(data.canCreate).toBe(false);
		expect(data.query).toBe("");
	});

	it("applies the filters of the query and keeps them in the page links", async () => {
		const data = await loadWith(
			member,
			`?type=${boardId}&status=planned&page=1`,
		);
		expect(data.rows.map((row: { slug: string }) => row.slug)).toEqual([
			"lboard-2026-02-05",
			"lboard-2026-01-05",
		]);
		expect(data.filters).toMatchObject({ type: boardId, status: "planned" });
		expect(data.query).toBe(`type=${boardId}&status=planned`);
	});

	it("reads a malformed page as the first page", async () => {
		const data = await loadWith(member, "?page=abc");
		expect(data.page).toBe(1);
		expect(data.rows).toHaveLength(2);
	});
});

describe("the dashboard lists", () => {
	it("splits the readable protocols into upcoming (nearest first) and recent (newest first)", async () => {
		const { dashboardProtocols } =
			await import("#lib/server/protocols/list.ts");
		const { requestPolicy, actorOf } =
			await import("#lib/server/permissions/request.ts");
		const policy = await requestPolicy(member as never);
		const lists = await dashboardProtocols(
			db(),
			policy.filter(actorOf(member as never), "core:protocol.read"),
			Temporal.PlainDate.from("2026-01-20"),
		);
		// The planned protocols of the readable type from the given day on are upcoming; none is drafted yet.
		expect(lists.upcoming.map((row) => row.slug)).toEqual([
			"lboard-2026-02-05",
		]);
		expect(lists.recent).toEqual([]);
	});

	it("tells the page that a protocol was deleted, and keeps that out of the page links", async () => {
		const list = await loadWith(member, "?deleted=1&status=draft");
		expect(list).toMatchObject({ deleted: true, query: "status=draft" });
		expect((await loadWith(member)).deleted).toBe(false);
	});
});
