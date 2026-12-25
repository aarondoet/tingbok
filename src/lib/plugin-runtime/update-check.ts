/*
 * The daily update check of the pinned plugins: the running instance reads the
 * sources record the builder left in `build/`, asks each git repository for its newest release and stores
 * the result per specifier. Nothing is installed or downloaded beyond the refs and one commit's date, and
 * every instance that runs the check writes the same rows, so a repeated run only refreshes them.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";
import {
	db,
	type Database,
	transaction,
	type Transaction,
} from "../server/db/index.ts";
import { pluginUpdateCheck } from "../server/db/schema/plugin-update-check.ts";
import { PLUGIN_SOURCES_FILE, type PluginSourceRecord } from "./builder.ts";
import { listRemoteRefs } from "./sources.ts";
import { checkUpdate, commitDate, type GitRunner } from "./updates.ts";

const execFileAsync = promisify(execFile);

/** Runs every day at 04:00 in the instance zone, after the audit purge (03:30). */
export const PLUGIN_UPDATE_CRON = "0 4 * * *";

const gitRecord = v.object({
	source: v.literal("git"),
	specifier: v.string(),
	url: v.string(),
	subdir: v.optional(v.string()),
	ref: v.optional(v.string()),
	tag: v.optional(v.string()),
	commit: v.string(),
	reproducible: v.boolean(),
});
const npmRecord = v.object({
	source: v.literal("npm"),
	specifier: v.string(),
	name: v.string(),
	range: v.optional(v.string()),
});
const sourcesFile = v.object({
	version: v.literal(1),
	plugins: v.array(v.variant("source", [gitRecord, npmRecord])),
});

/** Where the builder leaves the sources record: `build/` beside the running server (its working folder). */
export function pluginSourcesPath(root: string = process.cwd()): string {
	return join(root, "build", PLUGIN_SOURCES_FILE);
}

/**
 * Reads the builder's sources record. Returns no plugins when the file is missing (development, or an
 * image built without plugins), and throws when it exists but is not a valid record.
 */
export function readPluginSources(
	path: string,
	read: (path: string) => string = (file) => readFileSync(file, "utf8"),
): PluginSourceRecord[] {
	let text: string;
	try {
		text = read(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const result = v.safeParse(sourcesFile, JSON.parse(text));
	if (!result.success) {
		throw new Error(`${path} is not a plugin sources record`);
	}
	return result.output.plugins as PluginSourceRecord[];
}

/** One stored result: what the check found for a specifier. */
export type UpdateRow = {
	specifier: string;
	status: "current" | "newer" | "not-checked" | "error";
	pinned: string | undefined;
	newest: string | undefined;
	released: string | undefined;
	detail: string | undefined;
};

/** Runs one git command in the current folder, or in `cwd`; the error message is git's own. */
export const runGit: GitRunner = async (args, cwd) => {
	const { stdout } = await execFileAsync("git", [...args], {
		cwd,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		maxBuffer: 1 << 24,
	});
	return stdout;
};

/**
 * Checks every plugin of the record. A git plugin is compared with its repository's newest release; an
 * npm package is not checked; a repository that cannot be read is stored as an error for that plugin
 * only, so one unreachable repository does not hide the others.
 */
export async function checkPlugins(
	records: readonly PluginSourceRecord[],
	{
		git = runGit,
		scratch = () => mkdtempSync(join(tmpdir(), "plugin-updates-")),
	}: { git?: GitRunner; scratch?: () => string } = {},
): Promise<UpdateRow[]> {
	const dir = scratch();
	try {
		const rows: UpdateRow[] = [];
		for (const [index, record] of records.entries()) {
			if (record.source === "npm") {
				rows.push({
					specifier: record.specifier,
					status: "not-checked",
					pinned: undefined,
					newest: undefined,
					released: undefined,
					detail: "npm packages are not compared with git releases",
				});
				continue;
			}
			try {
				const refs = await listRemoteRefs(record.url, (args) => git(args));
				const result = await checkUpdate(
					record.ref,
					refs,
					(commit) =>
						commitDate(git, record.url, commit, join(dir, String(index))),
					record.subdir,
				);
				rows.push(
					result.status === "not-checked"
						? {
								specifier: record.specifier,
								status: "not-checked",
								pinned: undefined,
								newest: undefined,
								released: undefined,
								detail: result.reason,
							}
						: {
								specifier: record.specifier,
								status: result.status,
								pinned: result.pinned,
								newest: result.newest,
								released: result.released,
								detail: undefined,
							},
				);
			} catch (error) {
				rows.push({
					specifier: record.specifier,
					status: "error",
					pinned: undefined,
					newest: undefined,
					released: undefined,
					detail: (error as Error).message,
				});
			}
		}
		return rows;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * Stores the rows, one upsert per specifier, in one transaction. A repeated run (another instance, or the
 * next day) overwrites the row, so the stored state is the latest check.
 */
export async function storeUpdates(
	tx: Transaction | Database,
	rows: readonly UpdateRow[],
	checkedAt: Temporal.Instant,
): Promise<void> {
	for (const row of rows) {
		const values = {
			status: row.status,
			pinned: row.pinned ?? null,
			newest: row.newest ?? null,
			released:
				row.released === undefined
					? null
					: Temporal.PlainDate.from(row.released),
			detail: row.detail ?? null,
			checkedAt,
		};
		await tx
			.insert(pluginUpdateCheck)
			.values({ specifier: row.specifier, ...values })
			.onConflictDoUpdate({
				target: pluginUpdateCheck.specifier,
				set: values,
			});
	}
}

/** The stored results of the plugins in the record, in its order; a plugin never checked has none. */
export async function loadUpdates(
	database: Database,
	records: readonly PluginSourceRecord[],
): Promise<
	{
		record: PluginSourceRecord;
		row: typeof pluginUpdateCheck.$inferSelect | undefined;
	}[]
> {
	const specifiers = records.map((record) => record.specifier);
	if (specifiers.length === 0) return [];
	const rows = await database.query.pluginUpdateCheck.findMany({
		where: { specifier: { in: specifiers } },
	});
	const bySpecifier = new Map(rows.map((row) => [row.specifier, row]));
	return records.map((record) => ({
		record,
		row: bySpecifier.get(record.specifier),
	}));
}

/**
 * One run of the check: reads the record, checks every plugin and stores the rows in one transaction.
 * Returns the rows, so the job can log the outcome.
 */
export async function runUpdateCheck({
	path = pluginSourcesPath(),
	git = runGit,
	database = db(),
	now = Temporal.Now.instant(),
}: {
	path?: string;
	git?: GitRunner;
	database?: Database;
	now?: Temporal.Instant;
} = {}): Promise<UpdateRow[]> {
	const rows = await checkPlugins(readPluginSources(path), { git });
	await transaction((tx) => storeUpdates(tx, rows, now), database);
	return rows;
}

/** One pinned plugin as the admin overview shows it. `status` is `unchecked` before the first check. */
export type UpdateView = {
	specifier: string;
	status: UpdateRow["status"] | "unchecked";
	pinned: string | undefined;
	newest: string | undefined;
	released: string | undefined;
	detail: string | undefined;
};

/** The stored results of the build's pinned plugins, for the admin overview. */
export async function updatesView(
	database: Database = db(),
	path: string = pluginSourcesPath(),
): Promise<UpdateView[]> {
	const entries = await loadUpdates(database, readPluginSources(path));
	return entries
		.filter(({ record }) => record.source === "git")
		.map(({ record, row }) => ({
			specifier: record.specifier,
			status: row?.status ?? "unchecked",
			pinned: row?.pinned ?? undefined,
			newest: row?.newest ?? undefined,
			released: row?.released?.toString(),
			detail: row?.detail ?? undefined,
		}));
}
