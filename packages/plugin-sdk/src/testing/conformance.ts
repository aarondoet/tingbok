/*
 * The conformance checks every plugin passes: its manifest, the resolution of its
 * dependencies and their version behaviour, the isolation of its database, the idempotence of its
 * migrations, its permission and hook point declarations, the redelivery of its events, and the reads of plugins it
 * does not declare. `conformanceChecks` returns named checks; a plugin's test file runs each one:
 *
 * ```ts
 * for (const check of conformanceChecks({ plugins, id, database })) it(check.name, check.run);
 * ```
 *
 * The lint checks read the plugin's rules from its manifest; the checks that run a document through the
 * engine (suppression, quick fixes, purity) need the host's engine, passed as `syntax`. Checks for
 * features this release does not have (SEO head data, the confidentiality reader, client exports) join
 * this list with their features. The message catalogues are checked by the build (`npm run i18n:check`).
 */
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type { PluginId } from "../plugin/id.ts";
import { manifestIssues, syntaxContributions } from "../plugin/manifest.ts";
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
	type TestHostOptions,
	type TestPlugin,
} from "./host.ts";
import type {
	Diagnostic,
	LintRuleDef,
	ProtocolTree,
	QuickFixContext,
} from "../syntax/types.ts";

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
	/** The programs of the plugins, as `createTestHost` takes them: `setup` asks for them. */
	binaries?: TestHostOptions["binaries"];
	/** The host's document engine, for the checks that run a text through it (lint suppression, quick fixes, purity). */
	syntax?: SyntaxHarness;
}

/**
 * The document engine as the lint checks drive it. The engine lives in the application, not in this
 * package, so the host that runs the checks supplies it.
 */
export interface SyntaxHarness {
	/** Texts whose diagnostics the plugin's rules report: the plugin's own fixtures. */
	readonly samples: readonly string[];
	/** The context the rules and quick fixes run with: the protocol, its type, the plugin's settings and the clock. */
	readonly context: QuickFixContext;
	/** Lints a text with the registered syntax, the suppression pass included. */
	lint(text: string): Diagnostic[];
	/** Parses a text into the tree the rules read. */
	parse(text: string): ProtocolTree;
	/** Writes a tree back to its text. */
	serialize(tree: ProtocolTree): string;
}

/** Versions tried for a dependency's range, besides the version that the checks were given. */
const CANDIDATE_VERSIONS = [
	"0.0.1",
	"0.1.0",
	"0.2.0",
	"0.3.0",
	"0.3.1",
	"0.4.0",
	"0.5.0",
	"0.6.0",
	"0.7.0",
	"0.8.0",
	"0.9.0",
	"1.0.0",
	"1.2.0",
	"1.2.3",
	"2.0.0",
	"3.0.0",
	"9.0.0",
];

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

/** The type of the published protocol the confidentiality checks read: its public version is open to everyone. */
const PUBLIC_TYPE = {
	id: "conformance",
	name: "Conformance",
	shortName: "CF",
	anonymousRead: true,
};

/** What every host of the checks is started with. */
const hostOf = async ({ database, binaries }: ConformanceOptions) => ({
	database: await database(),
	...(binaries === undefined ? {} : { binaries }),
});

/** Runs `fn` on a host of the given plugins and closes it afterwards. */
async function withHost<T>(
	options: ConformanceOptions,
	plugins: readonly TestPlugin[],
	fn: (host: TestHost) => Promise<T> | T,
): Promise<T> {
	const host = await createTestHost({
		plugins,
		...(await hostOf(options)),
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
function versionsAround(
	range: string,
	given: string,
): { version: string; inside: boolean }[] {
	const candidates = [...CANDIDATE_VERSIONS, given].toSorted(compareVersions);
	const inside = candidates.find((version) => satisfiesRange(version, range));
	if (inside === undefined) {
		throw new Error(`No candidate version satisfies the range ${range}`);
	}
	const outside = candidates.filter(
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
	for (const { version, inside } of versionsAround(
		range,
		target.manifest.version,
	)) {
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

const LINT_LEVELS = ["info", "warn", "error", "critical"];
const LINT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The rule ID without its instance part: `acme:style/phrase:asap` is `acme:style/phrase`. */
function baseOf(ruleId: string): string {
	const colon = ruleId.indexOf(":", ruleId.indexOf("/") + 1);
	return colon === -1 ? ruleId : ruleId.slice(0, colon);
}

/** The text with the instance comment of a diagnostic added at the end of its line. */
function withLineComment(text: string, d: Diagnostic): string {
	const lines = text.split("\n");
	const index = d.anchor.startLine - 1;
	lines[index] =
		`${lines[index]} <!-- lint-ignore ${d.ruleId} reason="conformance check" -->`;
	return lines.join("\n");
}

/** The text with a scope attribute added to a heading or list item line, or undefined for another line. */
function withScopeAttribute(text: string, d: Diagnostic): string | undefined {
	const lines = text.split("\n");
	const index = d.anchor.startLine - 1;
	const line = lines[index] as string;
	if (!/^(?:#{1,6}\s|\s*(?:[-*+]|\d+\.)\s)/.test(line) || line.endsWith("}")) {
		return undefined;
	}
	lines[index] = `${line} {lint-ignore=${d.ruleId} reason="conformance check"}`;
	return lines.join("\n");
}

/**
 * The text with the front-matter key of the top-level block that holds a diagnostic, or undefined when
 * no block holds it. The key is written into the block's front matter, which every block type accepts.
 */
function withBlockKey(
	text: string,
	d: Diagnostic,
	tree: ProtocolTree,
): string | undefined {
	const offset = d.anchor.offsets.start;
	const block = tree.children.find((node) => {
		const at = node.position as {
			start: { offset: number };
			end: { offset: number };
		};
		return (
			node.type === "block" &&
			at.start.offset <= offset &&
			offset < at.end.offset
		);
	});
	if (block === undefined) {
		return undefined;
	}
	const opener = (block.position as { start: { line: number } }).start.line - 1;
	const lines = text.split("\n");
	const key = [
		"lint-ignore:",
		`  - rule: ${d.ruleId}`,
		"    reason: conformance check",
	];
	if (lines[opener + 1] === "---") {
		lines.splice(opener + 2, 0, ...key);
	} else {
		lines.splice(opener + 1, 0, "---", ...key, "---");
	}
	return lines.join("\n");
}

/** The lint checks: the rules' declarations from the manifest, and their behaviour through the engine. */
function lintChecks(options: ConformanceOptions): ConformanceCheck[] {
	const rules = (): readonly LintRuleDef[] =>
		syntaxContributions(pluginOf(options).manifest).flatMap(
			(syntax) => syntax.lintRules ?? [],
		);
	const checks: ConformanceCheck[] = [
		{
			name: "names its lint rules in its own namespace, in kebab case",
			run() {
				for (const rule of rules()) {
					for (const id of [rule.id, ...(rule.aliases ?? [])]) {
						const name = id.slice(`${options.id}/`.length);
						assert.ok(
							id.startsWith(`${options.id}/`) && LINT_NAME.test(name),
							`lint rule ${id} is not ${options.id}/<kebab-case>`,
						);
					}
				}
				return Promise.resolve();
			},
		},
		{
			name: "declares a level, a scope and instances that the host accepts, and a check or a lintBody",
			run() {
				const contributions = syntaxContributions(pluginOf(options).manifest);
				for (const rule of rules()) {
					assert.ok(LINT_LEVELS.includes(rule.level), `${rule.id} level`);
					assert.ok(
						rule.scope === undefined ||
							rule.scope === "block" ||
							rule.scope === "document",
						`${rule.id} scope`,
					);
					assert.ok(
						rule.instances === undefined ||
							rule.instances === "static" ||
							rule.instances === "dynamic",
						`${rule.id} instances`,
					);
					assert.ok(
						rule.check !== undefined ||
							contributions.some(
								(syntax) =>
									syntax.lintBody !== undefined &&
									syntax.lintRules?.includes(rule),
							),
						`${rule.id} needs a check, or a lintBody to report it`,
					);
				}
				return Promise.resolve();
			},
		},
	];
	if (options.syntax === undefined) {
		return checks;
	}
	const harness = options.syntax;
	const ownRules = (text: string) =>
		harness
			.lint(text)
			.filter((d) => rules().some((rule) => rule.id === baseOf(d.ruleId)));
	checks.push(
		{
			name: "runs its lint checks as pure functions of the tree",
			run() {
				const { context } = harness;
				for (const sample of harness.samples) {
					const tree = harness.parse(sample);
					const before = harness.serialize(tree);
					for (const rule of rules()) {
						if (rule.check === undefined) continue;
						const first = rule.check(tree, context);
						const second = rule.check(tree, context);
						assert.deepEqual(second, first, `${rule.id} repeats its result`);
					}
					assert.equal(
						harness.serialize(tree),
						before,
						"a check leaves the tree unchanged",
					);
				}
				return Promise.resolve();
			},
		},
		{
			name: "suppresses each of its diagnostics end to end, and never a critical one",
			run() {
				for (const sample of harness.samples) {
					const tree = harness.parse(sample);
					for (const d of ownRules(sample)) {
						const unsuppressed = (diagnostics: Diagnostic[]) =>
							diagnostics.filter(
								(x) => x.ruleId === d.ruleId && x.suppression === undefined,
							).length;
						const before = unsuppressed(harness.lint(sample));
						if (d.level === "critical") {
							const after = harness.lint(withLineComment(sample, d));
							assert.equal(
								unsuppressed(after),
								before,
								`${d.ruleId} is critical and not suppressed`,
							);
							assert.ok(
								after.some((x) => x.ruleId === "core/unsuppressible"),
								`${d.ruleId} reports core/unsuppressible`,
							);
							continue;
						}
						const attempts = [
							withLineComment(sample, d),
							withScopeAttribute(sample, d),
							withBlockKey(sample, d, tree),
						];
						const suppressed = attempts.map((text) => {
							if (text === undefined) return undefined;
							return unsuppressed(harness.lint(text)) < before;
						});
						assert.ok(
							suppressed[0] === true || suppressed[2] === true,
							`${d.ruleId} is suppressed by its instance comment, or by its block key`,
						);
						assert.ok(
							suppressed[1] !== false,
							`${d.ruleId} is not suppressed by its scope attribute`,
						);
					}
				}
				return Promise.resolve();
			},
		},
		{
			name: "offers quick fixes that remove the diagnostic they are offered for",
			run() {
				const { context } = harness;
				for (const sample of harness.samples) {
					const tree = harness.parse(sample);
					for (const d of ownRules(sample)) {
						const rule = rules().find(
							(r) => r.id === baseOf(d.ruleId),
						) as LintRuleDef;
						if (rule.quickFixes === undefined) continue;
						const fixes = rule.quickFixes(d, tree, context);
						const again = rule.quickFixes(d, tree, context);
						assert.deepEqual(
							again.map((fix) => fix.id),
							fixes.map((fix) => fix.id),
							`${d.ruleId} offers the same fixes twice`,
						);
						const count = (diagnostics: Diagnostic[]) =>
							diagnostics.filter((x) => x.ruleId === d.ruleId).length;
						const before = count(harness.lint(sample));
						for (const fix of fixes) {
							// Each fix works on a fresh tree: a tree cannot be copied, and a fix may change it.
							const copy = harness.parse(sample);
							const next = fix.apply(copy, context) ?? copy;
							const after = count(harness.lint(harness.serialize(next)));
							assert.ok(
								after < before,
								`fix ${fix.id} of ${d.ruleId} removes it`,
							);
						}
					}
				}
				return Promise.resolve();
			},
		},
	);
	return checks;
}

/** The marker text the confidentiality check plants in the internal part of its protocol. */
export const INTERNAL_MARKER = "CONFORMANCE-internal-marker-5e1d";
const PUBLIC_MARKER = "CONFORMANCE-public-marker-0b7a";

/** A form that names a protocol. */
function formNaming(protocolId: string): FormData {
	const form = new FormData();
	form.set("protocolId", protocolId);
	return form;
}

/**
 * Drives what a public reader can reach on the plugin, as an anonymous actor: its routes with
 * `auth: "public"`, and its routes and actions that need only `core:protocol.read`. Their handlers run
 * with the id of a protocol whose internal part and whose internal attachment carry a marker (the plugin's
 * `ctx.protocols` and `ctx.attachments` serve them to the system actor), and nothing they return may contain it.
 * A handler that rejects the input is fine; one that returns internal text is not.
 */
async function checkConfidentiality(
	options: ConformanceOptions,
): Promise<void> {
	const protocolId = "00000000-0000-4000-8000-000000000c0f";
	const protocols = [
		{
			id: protocolId,
			typeId: PUBLIC_TYPE.id,
			publishedAt: "2026-01-06T10:00:00Z",
			publicText: `## Open\n\n${PUBLIC_MARKER}\n`,
			internalText: `## Open\n\n${PUBLIC_MARKER}\n\n\`\`\`internal\n${INTERNAL_MARKER}\n\`\`\`\n`,
			attachments: [
				{
					id: protocolId,
					name: `${INTERNAL_MARKER}.txt`,
					access: "internal" as const,
					content: INTERNAL_MARKER,
				},
			],
		},
	];
	const host = await createTestHost({
		plugins: options.plugins,
		...(await hostOf(options)),
		types: [PUBLIC_TYPE],
		protocols,
	});
	try {
		assertProvisioned(host, options.id);
		const surfaces = host.surfaces(options.id);
		const reachable: {
			what: string;
			handler: (i: never, c: never) => unknown;
			/** The inputs of a route that takes no JSON. */
			bodies?: unknown[];
			params?: Record<string, string>;
		}[] = [];
		for (const { method, path, route } of surfaces.routes) {
			const open =
				route.auth === "public" || route.permission === "core:protocol.read";
			if (open) {
				reachable.push({
					what: `${method} ${path}`,
					handler: route.handler as never,
					...(route.body === "raw" && {
						bodies: [new TextEncoder().encode(JSON.stringify({ protocolId }))],
					}),
					...(route.body === "form" && { bodies: [formNaming(protocolId)] }),
					// Whatever a parameter is called: it names the protocol, or its attachment.
					params: Object.fromEntries(
						[...path.matchAll(/:(\w+)/g)].map(([, name]) => [name, protocolId]),
					),
				});
			}
		}
		for (const { lang, load } of surfaces.views) {
			reachable.push({
				what: `the view of "${lang}"`,
				handler: () =>
					load(
						{
							protocolId,
							version: "public",
							blocks: [{ attributes: {}, body: PUBLIC_MARKER }],
						},
						{ kind: "anonymous" },
					),
			});
		}
		for (const { name, def } of surfaces.actions) {
			if (def.permission === "core:protocol.read") {
				reachable.push({
					what: `action ${name}`,
					handler: def.handler as never,
				});
			}
		}
		const ctx = {
			db: host.db(options.id),
			actor: { kind: "anonymous" },
			query: new URLSearchParams({ protocolId }),
			headers: new Headers(),
			locale: "en",
		};
		const inputs = [
			undefined,
			{},
			{ protocolId, id: protocolId, protocol: protocolId },
		];
		for (const { what, handler, bodies = inputs, params = {} } of reachable) {
			for (const input of bodies) {
				let result: unknown;
				try {
					result = await handler(input as never, { ...ctx, params } as never);
					if (result instanceof Response) result = await result.text();
				} catch {
					continue;
				}
				assert.ok(
					!JSON.stringify(result ?? null).includes(INTERNAL_MARKER),
					`${what} returns internal protocol text to a public reader`,
				);
			}
		}
	} finally {
		await host.close();
	}
}

/**
 * Runs the plugin's `seo.head` handlers over a protocol page whose internal part carries a marker. The
 * base head holds only public text; whatever the handlers add to the title, description, Open Graph
 * properties, meta tags or JSON-LD must not contain the internal marker (SPEC §8.10).
 */
async function checkSeoHead(options: ConformanceOptions): Promise<void> {
	const protocolId = "00000000-0000-4000-8000-000000000c0f";
	const host = await createTestHost({
		plugins: options.plugins,
		...(await hostOf(options)),
		types: [PUBLIC_TYPE],
		protocols: [
			{
				id: protocolId,
				typeId: PUBLIC_TYPE.id,
				publishedAt: "2026-01-06T10:00:00Z",
				publicText: `## Open\n\n${PUBLIC_MARKER}\n`,
				internalText: `## Open\n\n${PUBLIC_MARKER}\n\n\`\`\`internal\n${INTERNAL_MARKER}\n\`\`\`\n`,
			},
		],
	});
	try {
		assertProvisioned(host, options.id);
		const base = {
			title: PUBLIC_MARKER,
			description: PUBLIC_MARKER,
			canonical: "https://example.test/p/conformance/open",
			robots: { follow: true, extra: [] },
			openGraph: { "og:title": PUBLIC_MARKER },
			meta: [],
			jsonLd: [{ "@type": "Report", name: PUBLIC_MARKER }],
		};
		const head = await host.hooks.run(
			"seo.head",
			{
				page: { kind: "protocol", protocolId, typeId: PUBLIC_TYPE.id },
				locale: "en",
			},
			{ inner: () => Promise.resolve(base) },
		);
		assert.ok(
			!String(JSON.stringify(head)).includes(INTERNAL_MARKER),
			"seo.head returns internal protocol text in the head data of a public page",
		);
	} finally {
		await host.close();
	}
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
		{
			name: "defines every hook point its manifest declares",
			async run() {
				await withHost(options, options.plugins, (host) => {
					assertProvisioned(host, options.id);
					const missing = (plugin().manifest.hookPoints ?? [])
						.map((point) => point.name)
						.filter((name) => !host.hooks.defined(`${options.id}/${name}`));
					assert.deepEqual(
						missing,
						[],
						"declared hook points that setup does not define (ctx.hooks.defineHook)",
					);
				});
			},
		},
		{
			name: "defines the actions that preview and test its rule actions",
			async run() {
				await withHost(options, options.plugins, (host) => {
					assertProvisioned(host, options.id);
					const missing = (plugin().manifest.ruleActions ?? [])
						.flatMap(({ preview, test }) => [preview, test])
						.filter(
							(name) =>
								name !== undefined &&
								host.action(options.id, name) === undefined,
						);
					assert.deepEqual(
						missing,
						[],
						"actions named by a rule action that setup does not define (ctx.actions.define)",
					);
				});
			},
		},
		{
			name: "loads views only for the block types its manifest declares",
			async run() {
				await withHost(options, options.plugins, (host) => {
					assertProvisioned(host, options.id);
					const declared = new Set(
						syntaxContributions(plugin().manifest).flatMap(
							({ lang, aliases = [] }) => [lang, ...aliases],
						),
					);
					assert.deepEqual(
						host
							.surfaces(options.id)
							.views.map((view) => view.lang)
							.filter((lang) => !declared.has(lang)),
						[],
						"block types with a loader (ctx.views.define) that the manifest does not declare",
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

	checks.push(...lintChecks(options));

	checks.push({
		name: "keeps internal text from a public reader on its routes, actions and block views",
		run: () => checkConfidentiality(options),
	});

	checks.push({
		name: "keeps internal text out of the head data of its public pages",
		run: () => checkSeoHead(options),
	});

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
