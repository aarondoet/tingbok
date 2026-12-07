/*
 * The conformance checks every plugin passes (SPEC §8.10): its manifest, the resolution of its
 * dependencies and their version behaviour, the isolation of its database, the idempotence of its
 * migrations, its permission declarations, the redelivery of its events, and the reads of plugins it
 * does not declare. `conformanceChecks` returns named checks; a plugin's test file runs each one:
 *
 * ```ts
 * for (const check of conformanceChecks({ plugins, id, database })) it(check.name, check.run);
 * ```
 *
 * Checks for features this release does not have (lint suppression, quick fixes, SEO head data, the
 * confidentiality reader, client exports) join this list with their features. The message catalogues
 * are checked by the build (`npm run i18n:check`).
 */
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type { PluginId } from "../plugin/id.ts";
import { manifestIssues } from "../plugin/manifest.ts";
import { compareVersions, satisfiesRange } from "../plugin/version.ts";
import { pluginSchemaName, sqlstateOf } from "../runtime/database.ts";
import {
	type BlockReason,
	type DependencyKind,
	type PluginState,
} from "../runtime/registry.ts";
import {
	createTestHost,
	type TestDatabaseConfig,
	type TestHost,
	type TestPlugin,
} from "./host.ts";

/** One named check; a test file registers it with `it(name, run)`. */
export interface ConformanceCheck {
	name: string;
	run(): Promise<void>;
}

export interface ConformanceOptions {
	/** Every plugin the checks may install: the plugin under test and the plugins it depends on. */
	plugins: readonly TestPlugin[];
	/** The plugin under test. */
	id: PluginId;
	/**
	 * The scratch database's connection, read when a check runs (the caller creates the database, see
	 * `databaseFromEnv`), so the checks can be registered before it exists.
	 */
	database: () => TestDatabaseConfig | Promise<TestDatabaseConfig>;
}

/** Versions tried for a dependency's range: one inside it, and the nearest ones below and above it. */
const CANDIDATE_VERSIONS = [
	"0.0.1",
	"0.1.0",
	"0.9.0",
	"1.0.0",
	"1.2.0",
	"1.2.3",
	"2.0.0",
	"3.0.0",
	"9.0.0",
].toSorted(compareVersions);

const DEPENDENCY_KINDS: readonly DependencyKind[] = [
	"required",
	"optional",
	"recommended",
];

function pluginOf(options: ConformanceOptions): TestPlugin {
	const plugin = options.plugins.find((p) => p.manifest.id === options.id);
	if (!plugin) {
		throw new Error(
			`The plugin ${options.id} is not among the plugins of the checks`,
		);
	}
	return plugin;
}

function declaredDependencies(
	plugin: TestPlugin,
): [DependencyKind, PluginId, string][] {
	return DEPENDENCY_KINDS.flatMap((kind) =>
		Object.entries(plugin.manifest.dependencies?.[kind] ?? {}).map(
			([dependency, range]) =>
				[kind, dependency as PluginId, range] as [
					DependencyKind,
					PluginId,
					string,
				],
		),
	);
}

/** Runs `fn` on a host of the given plugins and closes it afterwards. */
async function withHost<T>(
	options: ConformanceOptions,
	plugins: readonly TestPlugin[],
	fn: (host: TestHost) => Promise<T> | T,
): Promise<T> {
	const host = await createTestHost({
		plugins,
		database: await options.database(),
	});
	try {
		return await fn(host);
	} finally {
		await host.close();
	}
}

function assertProvisioned(host: TestHost, id: PluginId): void {
	const failure = host.failures.get(id);
	if (failure !== undefined) {
		throw new Error(`${id} must be provisioned, but: ${failure}`);
	}
}

function stateOf(host: TestHost, id: PluginId): PluginState {
	const state = host.resolution.states.get(id);
	if (state === undefined) {
		throw new Error(`${id} is not among the installed plugins`);
	}
	return state;
}

/** The state of a plugin that must run; throws with the reason otherwise. */
function enabledOf(
	host: TestHost,
	id: PluginId,
): Extract<PluginState, { status: "enabled" }> {
	const state = stateOf(host, id);
	if (state.status !== "enabled") {
		const detail =
			state.status === "blocked" ? JSON.stringify(state.reasons) : state.status;
		throw new Error(`${id} should run, but it is ${detail}`);
	}
	return state;
}

/** The state of a plugin that must be blocked; throws otherwise. */
function blockedOf(
	host: TestHost,
	id: PluginId,
): Extract<PluginState, { status: "blocked" }> {
	const state = stateOf(host, id);
	if (state.status !== "blocked") {
		throw new Error(`${id} should be blocked, but it is ${state.status}`);
	}
	return state;
}

/** A copy of a plugin whose manifest declares another version. */
function withVersion(plugin: TestPlugin, version: string): TestPlugin {
	return { ...plugin, manifest: { ...plugin.manifest, version } };
}

/**
 * The versions to try for a range: one inside it, the nearest one below and the nearest one above
 * (when the candidates contain them).
 */
function versionsAround(range: string): { version: string; inside: boolean }[] {
	const inside = CANDIDATE_VERSIONS.find((version) =>
		satisfiesRange(version, range),
	);
	if (inside === undefined) {
		throw new Error(`No candidate version satisfies the range ${range}`);
	}
	const outside = CANDIDATE_VERSIONS.filter(
		(version) => !satisfiesRange(version, range),
	);
	const below = outside
		.filter((version) => compareVersions(version, inside) < 0)
		.at(-1);
	const above = outside.find((version) => compareVersions(version, inside) > 0);
	return [
		{ version: inside, inside: true },
		...(below === undefined ? [] : [{ version: below, inside: false }]),
		...(above === undefined ? [] : [{ version: above, inside: false }]),
	];
}

/**
 * Runs the plugin with each version of one dependency. A required dependency outside its range
 * blocks the plugin; an optional or recommended one leaves it running with a warning or a hint.
 */
async function checkDependency(
	options: ConformanceOptions,
	kind: DependencyKind,
	dependency: PluginId,
	range: string,
): Promise<void> {
	const target = options.plugins.find((p) => p.manifest.id === dependency);
	if (target === undefined) {
		throw new Error(
			`The dependency ${dependency} of ${options.id} is not among the plugins of the checks`,
		);
	}
	for (const { version, inside } of versionsAround(range)) {
		const plugins = options.plugins.map((p) =>
			p.manifest.id === dependency ? withVersion(target, version) : p,
		);
		const where = `${dependency} ${version} for ${kind} ${range}`;
		await withHost(options, plugins, (host) => {
			if (kind === "required" && !inside) {
				const state = blockedOf(host, options.id);
				const named = state.reasons.some(
					(reason: BlockReason) =>
						reason.code === "version-mismatch" &&
						reason.dependency === dependency,
				);
				assert.ok(
					named,
					`the block should name the version mismatch with ${where}`,
				);
				return;
			}
			const state = enabledOf(host, options.id);
			if (kind === "optional") {
				const warned = state.warnings.some(
					(w) =>
						w.code === "optional-version-mismatch" &&
						w.dependency === dependency,
				);
				assert.equal(warned, !inside, `the optional warning with ${where}`);
			} else if (kind === "recommended") {
				const hinted = state.hints.some(
					(h) => h.code === "needs-update" && h.dependency === dependency,
				);
				assert.equal(hinted, !inside, `the recommended hint with ${where}`);
			}
		});
	}
}

/** Asserts that a statement is refused by the role's privileges (SQLSTATE 42501). */
async function assertDenied(
	query: Promise<unknown>,
	what: string,
): Promise<void> {
	try {
		await query;
	} catch (error) {
		const code = sqlstateOf(error);
		assert.equal(
			code,
			"42501",
			`${what} should be refused by its privileges, got: ${String(error)}`,
		);
		return;
	}
	assert.fail(`${what} should be refused by its privileges`);
}

/** The conformance checks of one plugin, in the order they run. */
export function conformanceChecks(
	options: ConformanceOptions,
): ConformanceCheck[] {
	const plugin = () => pluginOf(options);
	const checks: ConformanceCheck[] = [
		{
			name: "has a valid manifest with its own id",
			run() {
				assert.deepEqual(manifestIssues(plugin().manifest), []);
				assert.equal(plugin().manifest.id, options.id);
				return Promise.resolve();
			},
		},
		{
			name: "resolves its dependencies and runs",
			async run() {
				await withHost(options, options.plugins, (host) => {
					enabledOf(host, options.id);
				});
			},
		},
		{
			name: "declares its permissions without conflicts",
			async run() {
				await withHost(options, options.plugins, (host) => {
					enabledOf(host, options.id);
					const declared = plugin().manifest.permissions ?? [];
					const registered = host.resolution.permissions
						.all()
						.filter((permission) => permission.owner === options.id);
					assert.equal(
						registered.length,
						declared.length,
						"every declared permission is registered",
					);
					const warnings = host.resolution.permissions.warnings.filter(
						(warning) => warning.owner === options.id,
					);
					assert.deepEqual(
						warnings,
						[],
						"the permission warnings of the plugin",
					);
				});
			},
		},
	];

	for (const [kind, dependency, range] of declaredDependencies(plugin())) {
		checks.push({
			name: `behaves for ${kind} ${dependency} ${range} below, inside and above its range`,
			run: () => checkDependency(options, kind, dependency, range),
		});
	}

	checks.push(
		{
			name: "migrates idempotently: a second provisioning applies nothing",
			async run() {
				await withHost(options, options.plugins, async (host) => {
					assertProvisioned(host, options.id);
					const again = await host.reprovision(options.id);
					assert.equal(again.applied, 0, "migrations applied again");
				});
			},
		},
		{
			name: "isolates its database: its role reaches only its own schema and outbox",
			async run() {
				await withHost(options, options.plugins, async (host) => {
					assertProvisioned(host, options.id);
					const db = host.db(options.id);
					// raw-sql: a core table created by the migrating login, which the plugin's role must not read.
					await host.admin.unsafe(
						`CREATE TABLE IF NOT EXISTS public.conformance_core (secret text)`,
					);
					// raw-sql: a probe that the plugin's role must be refused.
					await assertDenied(
						db.execute(sql`SELECT secret FROM public.conformance_core`),
						"a core table",
					);
					// raw-sql: a probe that the plugin's role must be refused.
					await assertDenied(
						db.execute(sql`CREATE TABLE public.conformance_intruder (x int)`),
						"creating a table in public",
					);
					for (const other of host.order) {
						if (other === options.id) continue;
						const schema = pluginSchemaName(other);
						// raw-sql: a probe table in another plugin's schema, created by the migrating login.
						await host.admin.unsafe(
							`CREATE TABLE IF NOT EXISTS "${schema}".conformance_probe (x int)`,
						);
						// raw-sql: a probe that the plugin's role must be refused.
						await assertDenied(
							db.execute(
								sql`SELECT x FROM ${sql.identifier(schema)}.conformance_probe`,
							),
							`a table of another plugin (${other})`,
						);
					}
					const own = pluginSchemaName(options.id);
					// raw-sql: the plugin writes its event into its own outbox, the one grant it has there.
					await db.execute(
						sql`INSERT INTO ${sql.identifier(own)}._outbox (name, payload) VALUES (${`${options.id}/conformance`}, '{}'::jsonb)`,
					);
					// raw-sql: a probe that the plugin's role must be refused: it does not read its outbox.
					await assertDenied(
						db.execute(sql`SELECT id FROM ${sql.identifier(own)}._outbox`),
						"reading its own outbox",
					);
				});
			},
		},
		{
			name: "redelivers its events without failing",
			async run() {
				await withHost(options, options.plugins, async (host) => {
					await host.deliverEvents();
					await host.deliverEvents();
				});
			},
		},
	);

	checks.push({
		name: "reports a read of a plugin it does not declare",
		async run() {
			const declared = new Set(
				declaredDependencies(plugin()).map(([, dependency]) => dependency),
			);
			await withHost(options, options.plugins, (host) => {
				const undeclared = host.order.find(
					(id) => id !== options.id && !declared.has(id),
				);
				// Every running plugin is declared: there is no undeclared read to check.
				if (undeclared === undefined) return;
				host.access(options.id).get(undeclared);
				assert.ok(
					host.logs.some(
						(entry) =>
							entry.level === "warn" &&
							(entry.details as { plugin?: string } | undefined)?.plugin ===
								undeclared,
					),
					`a read of ${undeclared} should be reported`,
				);
			});
		},
	});

	return checks;
}
