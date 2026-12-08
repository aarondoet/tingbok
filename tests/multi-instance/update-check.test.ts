/*
 * The plugin update check keeps its results in PostgreSQL only (SPEC §3.5). Two connections stand for two
 * instances on one database: both run the check at the same time, and the stored rows and the admin view
 * agree on both. The check's outcome is one row per plugin, however many instances write it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { Temporal } from "../../src/lib/time/temporal.ts";
import { connect } from "../../src/lib/server/db/client.ts";
import { migrateDatabase } from "../../src/lib/server/db/migrate.ts";
import { PLUGIN_SOURCES_FILE } from "../../src/lib/plugin-runtime/builder.ts";
import {
	runUpdateCheck,
	updatesView,
} from "../../src/lib/plugin-runtime/update-check.ts";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";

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

const remote = mkdtempSync(join(tmpdir(), "update-mi-remote-"));
const folder = mkdtempSync(join(tmpdir(), "update-mi-record-"));
const path = join(folder, PLUGIN_SOURCES_FILE);

function git(...args: string[]): string {
	return execFileSync("git", args, {
		cwd: remote,
		env,
		encoding: "utf8",
	}).trim();
}
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "first");
git("update-ref", "refs/tags/v1.0.0", "HEAD");
git("commit", "-q", "--allow-empty", "-m", "second");
git("tag", "-a", "v1.1.0", "-m", "release 1.1.0");
writeFileSync(
	path,
	JSON.stringify({
		version: 1,
		plugins: [
			{
				source: "git",
				specifier: `${remote}@v1.0.0`,
				url: remote,
				subdir: undefined,
				ref: "v1.0.0",
				tag: undefined,
				commit: "0".repeat(40),
				reproducible: true,
			},
		],
	}),
);

afterAll(() => {
	for (const dir of [remote, folder])
		rmSync(dir, { recursive: true, force: true });
});

describe("the update check across instances", () => {
	it("two instances checking at the same time store one row per plugin and agree on the view", async () => {
		const first = connect(dbConnectionOptions(config.db), 2);
		const second = connect(dbConnectionOptions(config.db), 2);
		try {
			const now = Temporal.Instant.from("2026-12-08T04:00:00Z");
			await Promise.all(
				[first, second, first].map(({ db }) =>
					runUpdateCheck({ path, database: db, now }),
				),
			);
			const rows = await first.db.query.pluginUpdateCheck.findMany({
				where: { specifier: { like: `${remote}%` } },
			});
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({ status: "newer", newest: "v1.1.0" });

			const [seen, seenByOther] = await Promise.all([
				updatesView(first.db, path),
				updatesView(second.db, path),
			]);
			expect(seen).toEqual(seenByOther);
			expect(seen[0]).toMatchObject({ status: "newer", newest: "v1.1.0" });
		} finally {
			await first.close();
			await second.close();
		}
	});
});
