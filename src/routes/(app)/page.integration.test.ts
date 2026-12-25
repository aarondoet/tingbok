vi.mock("../../lib/server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType, user } from "#lib/server/db/schema/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { load } from "./+page.server.ts";

const state = vi.hoisted(() => ({ config: undefined as unknown }));
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
state.config = config;
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000d1",
		name: "Dana",
		email: "dana@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000d2" },
	i18n: { locale: "en" },
};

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
	const [board] = await db()
		.insert(meetingType)
		.values({ name: "Dash board", shortName: "Dboard" })
		.returning({ id: meetingType.id });
	// A date far in the future stays upcoming whatever day the test runs.
	await transaction((tx) =>
		createProtocol(
			tx,
			{
				typeId: board!.id,
				date: Temporal.PlainDate.from("2999-01-05"),
				startNow: false,
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

it("lists the readable upcoming protocols of the signed-in user", async () => {
	const data = (await load({
		locals: member,
		url: new URL("http://localhost/"),
	} as never)) as Exclude<Awaited<ReturnType<typeof load>>, void>;
	expect(data.upcoming.map((row: { slug: string }) => row.slug)).toEqual([
		"dboard-2999-01-05",
	]);
	expect(data.recent).toEqual([]);
	expect(data.seo).toMatchObject({ robots: "noindex, nofollow", links: [] });
});
