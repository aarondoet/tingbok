import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../tests/helpers/clock.ts";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { PLUGIN_SOURCES_FILE, type PluginSourceRecord } from "./builder.ts";
import { runUpdateCheck, updatesView } from "./update-check.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);

const env = {
	...process.env,
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_COMMITTER_DATE: "2026-03-04T12:00:00Z",
};

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/** A remote with v1.0.0; a newer release is added by the tests that need one. */
const remote = mkdtempSync(join(tmpdir(), "update-db-remote-"));
const folder = mkdtempSync(join(tmpdir(), "update-db-record-"));
const path = join(folder, PLUGIN_SOURCES_FILE);

beforeAll(async () => {
	await startDatabase(config, {
		log: { info: vi.fn(), fatal: vi.fn() } as never,
	});
	git(remote, "init", "-q", "-b", "main");
	git(remote, "commit", "-q", "--allow-empty", "-m", "first");
	git(remote, "update-ref", "refs/tags/v1.0.0", "HEAD");
});

afterAll(async () => {
	await stopDatabase();
	for (const dir of [remote, folder])
		rmSync(dir, { recursive: true, force: true });
});

/** Writes the builder's record for the given plugins, as `tingbok-build` leaves it in build/. */
function record(plugins: PluginSourceRecord[]): void {
	writeFileSync(path, JSON.stringify({ version: 1, plugins }));
}

const pinned = (ref: string | undefined, url = remote): PluginSourceRecord => ({
	source: "git",
	specifier: `${url}${ref === undefined ? "" : `@${ref}`}`,
	url,
	subdir: undefined,
	ref,
	tag: undefined,
	commit: "0".repeat(40),
	reproducible: true,
});

const now = new FakeClock("2026-12-08T04:00:00Z").now();

describe("the update check in the database", () => {
	it("stores what it found and the admin overview reads it back", async () => {
		record([pinned("v1.0.0")]);
		const rows = await runUpdateCheck({ path, database: db(), now });
		expect(rows).toMatchObject([
			{ status: "current", pinned: "v1.0.0", newest: "v1.0.0" },
		]);
		expect(await updatesView(db(), path)).toEqual([
			{
				specifier: remote + "@v1.0.0",
				status: "current",
				pinned: "v1.0.0",
				newest: "v1.0.0",
				released: "2026-03-04",
				detail: undefined,
			},
		]);
	});

	it("overwrites the stored row when the next run finds a newer release", async () => {
		git(remote, "commit", "-q", "--allow-empty", "-m", "second");
		git(remote, "tag", "-a", "v1.1.0", "-m", "release 1.1.0");
		record([pinned("v1.0.0")]);
		// A second run (another instance, or the next day) refreshes the same row.
		await runUpdateCheck({ path, database: db(), now });
		await runUpdateCheck({ path, database: db(), now });
		const [view] = await updatesView(db(), path);
		expect(view).toMatchObject({ status: "newer", newest: "v1.1.0" });
		const count = await db().query.pluginUpdateCheck.findMany({
			where: { specifier: { like: `${remote}%` } },
		});
		expect(count).toHaveLength(1);
	});

	it("stores an error for an unreachable repository and shows plugins never checked as unchecked", async () => {
		const missing = join(folder, "gone");
		record([pinned("v1.0.0", missing), pinned("v1.1.0")]);
		await runUpdateCheck({ path, database: db(), now });
		const views = await updatesView(db(), path);
		expect(views[0]).toMatchObject({
			specifier: `${missing}@v1.0.0`,
			status: "error",
		});
		expect(views[0]!.detail).toBeTruthy();
		expect(views[1]).toMatchObject({ status: "current", newest: "v1.1.0" });

		record([pinned("v1.0.0"), pinned("v2.0.0", remote + "-never")]);
		await runUpdateCheck({ path, database: db(), now });
		const failed = await updatesView(db(), path);
		expect(failed[0]).toMatchObject({ status: "newer" });
		expect(failed[1]).toMatchObject({ status: "error" });

		// A plugin the daily check has not reached yet has no stored row.
		record([
			pinned("v1.0.0"),
			pinned("v1.1.0", "https://example.invalid/new.git"),
		]);
		const unreached = await updatesView(db(), path);
		expect(unreached[1]).toMatchObject({
			status: "unchecked",
			pinned: undefined,
		});
	});

	it("does nothing and writes nothing when the build has no record", async () => {
		const none = join(folder, "absent", PLUGIN_SOURCES_FILE);
		expect(await runUpdateCheck({ path: none, database: db(), now })).toEqual(
			[],
		);
		expect(await updatesView(db(), none)).toEqual([]);
	});

	it("keeps the checked time and the date as Temporal values", async () => {
		const row = await db().query.pluginUpdateCheck.findFirst({
			where: { specifier: remote + "@v1.0.0" },
		});
		expect(row!.checkedAt).toBeInstanceOf(Temporal.Instant);
		expect(row!.released?.toString()).toBe("2026-03-04");
	});
});
