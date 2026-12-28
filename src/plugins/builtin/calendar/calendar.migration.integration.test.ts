/* The accounts of the first releases, which had columns for CalDAV only, work on after the update. */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	startFakeCaldav,
} from "@tingbok/plugin-sdk/testing";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import type { AccountView } from "./accounts.ts";
import en from "./messages/english.ts";
import manifest from "./manifest.ts";
import { CALDAV } from "./providers.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const MIGRATIONS = fileURLToPath(new URL("./drizzle", import.meta.url));
/** The first migration that is about calendar services. */
const SERVICES = "20261228001459";
const database = await useTestDatabase();

const start = (migrations: string) =>
	createTestHost({
		database: databaseFromEnv(database.env),
		plugins: [
			{ manifest: manifest as never, server: server as never, migrations },
		],
	});

it("moves a CalDAV account with its password to the shape of every service", async () => {
	const older = await mkdtemp(join(tmpdir(), "calendar-migrations-"));
	for (const name of await readdir(MIGRATIONS)) {
		if (name < SERVICES) {
			await cp(join(MIGRATIONS, name), join(older, name), { recursive: true });
		}
	}
	const caldav = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "work", displayName: "Work" }],
	});
	try {
		const before = await start(older);
		expect([...before.failures]).toEqual([]);
		const at = "2026-12-20T10:00:00Z";
		// The test host's `ctx.secrets` seals a text as this.
		const sealed = `fake-secret:${CAL}:account:a-1:${Buffer.from("pw-ana").toString("base64url")}`;
		// raw-sql: the row as the earlier release wrote it; the schema in the code no longer has its columns.
		await before.admin`
			INSERT INTO plugin_builtin_calendar.account
				(id, scope, owner_id, label, server_url, username, sealed_password, created_at, updated_at)
			VALUES ('a-1', 'user', 'u-ana', 'Home', ${caldav.url}, 'ana', ${sealed}, ${at}, ${at})`;
		await before.close();

		const after = await start(MIGRATIONS);
		try {
			expect([...after.failures]).toEqual([]);
			const act = async (name: string, input: object) =>
				after.action(CAL, name)!.def.handler(
					input as never,
					{
						db: after.db(CAL),
						actor: { kind: "user", id: "u-ana" },
					} as never,
				);
			const values = [
				{ id: "serverUrl", value: caldav.url },
				{ id: "username", value: "ana" },
			];
			expect((await act("accounts", {})) as AccountView[]).toMatchObject([
				{ id: "a-1", provider: CALDAV, available: true, values },
			]);
			// The stored password still signs in.
			expect(
				await act("testAccount", {
					id: "a-1",
					provider: CALDAV,
					fields: { serverUrl: caldav.url, username: "ana" },
				}),
			).toMatchObject({ calendars: [{ displayName: "Work" }] });
		} finally {
			await after.close();
		}
	} finally {
		await caldav.close();
		await rm(older, { recursive: true, force: true });
	}
});
