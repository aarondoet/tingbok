import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { closePluginPools } from "#lib/plugin-runtime/db.ts";
import { startPluginActivation } from "#lib/plugin-runtime/live.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { startJobs, stopJobs } from "#lib/server/jobs/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { startStorage } from "#lib/server/storage/index.ts";
import { load } from "./+page.server.ts";

const { current } = vi.hoisted(() => ({
	current: { config: undefined as unknown },
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => current.config }));
vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
current.config = config;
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
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	await startPluginActivation();
});

afterAll(async () => {
	await stopJobs();
	stopPermissions();
	await closePluginPools();
	await stopBus();
	await stopDatabase();
});

const url = new URL("http://localhost/admin/plugins");

/** The HTTP redirect or error a load throws, or undefined when it resolves. */
async function refusalOf(promise: Promise<unknown>): Promise<unknown> {
	try {
		await promise;
	} catch (error) {
		if (isRedirect(error)) return { redirect: error.location };
		if (isHttpError(error)) return { status: error.status };
		throw error;
	}
	return undefined;
}

describe("the plugin admin page's load", () => {
	it("redirects an anonymous visitor to sign in", async () => {
		const refusal = await refusalOf(
			Promise.resolve(load({ locals: {} as App.Locals, url } as never)),
		);
		expect(refusal).toEqual({
			redirect: expect.stringContaining("/login"),
		});
	});

	it("refuses a signed-in member who is not an admin", async () => {
		const locals = {
			user: {
				id: "00000000-0000-4000-8000-0000000000b1",
				name: "Max",
				email: "max@example.org",
				locale: "en",
				groups: new Set(["member"]),
			},
			session: { id: "00000000-0000-4000-8000-0000000000b2" },
		} as unknown as App.Locals;
		expect(
			await refusalOf(Promise.resolve(load({ locals, url } as never))),
		).toEqual({
			status: 403,
		});
	});

	it("gives an admin the epoch and the bundled plugins with their status", async () => {
		const locals = {
			user: {
				id: "00000000-0000-4000-8000-0000000000a1",
				name: "Ada",
				email: "ada@example.org",
				locale: "en",
				groups: new Set([config.auth.groups.adminGroup]),
			},
			session: { id: "00000000-0000-4000-8000-0000000000a2" },
		} as unknown as App.Locals;
		const data = (await load({ locals, url } as never)) as {
			epoch: number;
			plugins: unknown[];
		};
		expect(data.epoch).toBe(0);
		expect(data.plugins).toEqual([
			expect.objectContaining({ id: "builtin:people" }),
			expect.objectContaining({ id: "builtin:attendance" }),
			expect.objectContaining({ id: "builtin:printer" }),
			expect.objectContaining({ id: "builtin:mail" }),
			expect.objectContaining({ id: "builtin:calendar" }),
			expect.objectContaining({ id: "builtin:meetings" }),
			expect.objectContaining({ id: "builtin:todos" }),
			expect.objectContaining({ id: "builtin:motions" }),
			expect.objectContaining({ id: "builtin:search" }),
			expect.objectContaining({ id: "builtin:retention" }),
		]);
	});

	it("leaves the update check out while PLUGIN_UPDATE_CHECK is off, and shows its results when on", async () => {
		const locals = {
			user: {
				id: "00000000-0000-4000-8000-0000000000a1",
				name: "Ada",
				email: "ada@example.org",
				locale: "en",
				groups: new Set([config.auth.groups.adminGroup]),
			},
			session: { id: "00000000-0000-4000-8000-0000000000a2" },
		} as unknown as App.Locals;
		const off = (await load({ locals, url } as never)) as { updates?: unknown };
		expect(off.updates).toBeUndefined();

		current.config = configFor(database, { PLUGIN_UPDATE_CHECK: "1" });
		// A folder without a build record: a build of this checkout may have left one in `build/`.
		const empty = mkdtempSync(join(tmpdir(), "no-build-record-"));
		const cwd = vi.spyOn(process, "cwd").mockReturnValue(empty);
		try {
			const on = (await load({ locals, url } as never)) as {
				updates?: unknown;
			};
			// The check has nothing to show, but the section is on.
			expect(on.updates).toEqual([]);
		} finally {
			cwd.mockRestore();
			rmSync(empty, { recursive: true });
			current.config = config;
		}
	});
});
