/*
 * Builds a plugin's public-API snapshot (`api-snapshot.ts`) from the plugin itself. Node-only.
 *
 * Events, actions and their permissions are only known once a server entry's `setup` has run, so
 * `setup` runs once against the host's real registrations (`createRegistrations`) and a server
 * context whose services are stubs: nothing is read from or written to a database, and no network
 * is used. The exports are the types that `setup` returns, read with the TypeScript checker, so a
 * changed signature is seen as well as a changed name.
 */
import ts from "typescript";
import type { ActionDeclarations, ServerContext } from "../plugin/context.ts";
import type { PluginId } from "../plugin/id.ts";
import type {
	PluginManifest,
	RuleActionDef,
	RuleTriggerDef,
	SurfaceDef,
} from "../plugin/manifest.ts";
import {
	actingContext,
	type ActorRef,
	createActing,
} from "../runtime/acting.ts";
import { createRegistrations } from "../runtime/registrations.ts";
import {
	buildServerContext,
	type ContextServices,
} from "../runtime/server-context.ts";
import { type ApiSnapshot, type Json, serialize } from "./api-snapshot.ts";

/**
 * The compiler options that resolve plugin sources as the host does: bundler resolution, `.ts`
 * import paths and the SDK's exports. Only types are read, so nothing is emitted.
 */
export const SNAPSHOT_COMPILER_OPTIONS: ts.CompilerOptions = {
	target: ts.ScriptTarget.ESNext,
	module: ts.ModuleKind.ESNext,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	allowImportingTsExtensions: true,
	strict: true,
	noEmit: true,
	skipLibCheck: true,
	verbatimModuleSyntax: true,
};

/** The parts of a server entry that the registrations need: its declared actions and its setup. */
export type SetupEntry = {
	actions: ActionDeclarations;
	setup(ctx: ServerContext): unknown;
};

/** What `setup` registers: each declared action's permission, and the names of the events. */
export type Registered = {
	actions: Record<string, string>;
	events: string[];
};

/** A stand-in for a host service that setup may only register with: any call does nothing. */
function quietService<T>(): T {
	return new Proxy({}, { get: () => () => undefined }) as T;
}

/**
 * Runs a server entry's `setup` against the host's registrations and stub services, and returns what it
 * registered. A `setup` that throws, uses the database, or leaves a declared action undefined is an error.
 */
export async function setupRegistrations(
	id: PluginId,
	version: string,
	entry: SetupEntry,
): Promise<Registered> {
	const declared = Object.keys(entry.actions);
	const events: string[] = [];
	const system: ActorRef = { kind: "system" };
	const acting = createActing(system);
	const registrations = createRegistrations({
		isActive: () => true,
		recordEvent: async () => undefined,
		signalLive: async () => undefined,
		subscribeEvent: (name) => {
			events.push(name);
		},
		asSystem: acting.asSystem,
		enqueue: async () => undefined,
		cancelQueued: async () => 0,
	});
	const registrar = registrations.registrar(id, declared);
	const services = {
		id,
		version,
		acting: actingContext(acting, {
			system,
			anonymous: { kind: "anonymous" },
			user: async (id) => ({ kind: "user", id }),
		}),
		db: () => {
			throw new Error("the database is not available while the API is read");
		},
		logger: quietService<ServerContext["logger"]>(),
		config: quietService<ServerContext["config"]>(),
		settings: quietService<ServerContext["settings"]>(),
		hooks: quietService<ServerContext["hooks"]>(),
		registrations: {
			actions: registrar.actions,
			routes: registrar.routes,
			jobs: registrar.jobs,
			events: registrar.events,
			identity: registrar.identity,
			availability: registrar.availability,
			datasets: registrar.datasets,
			views: registrar.views,
			live: registrar.live,
		},
		plugins: {
			get: () => undefined,
			version: () => undefined,
			satisfies: () => false,
			extend: () => {},
		},
		// Nothing is started while the API is read, and the programs may not have been fetched.
		binaries: { path: (name: string) => name },
		localeOf: async () => "en",
		timeZone: async () => "UTC",
		languages: () => ["en"],
	} as unknown as ContextServices;
	try {
		await entry.setup(buildServerContext(services));
	} catch (error) {
		throw new Error(
			`${id}: setup failed while its API was read: ${(error as Error).message}`,
			{ cause: error },
		);
	}
	const missing = registrations.missingActions(id, declared);
	if (missing.length > 0) {
		throw new Error(
			`${id}: setup does not define the declared action(s) ${missing.join(", ")}`,
		);
	}
	const actions = Object.fromEntries(
		declared.map((name) => [
			name,
			registrations.action(id, name)!.def.permission as string,
		]),
	);
	return {
		actions,
		events: events.map((event) => event.slice(id.length + 1)),
	};
}

/**
 * The name the checker gives the symbol key of a per-caller export (`CallerExports` in the SDK's exports module):
 * `__@CALLER_EXPORTS@<id>`. The id differs between builds, so the prefix is what is matched.
 */
const CALLER_KEY = "__@CALLER_EXPORTS";

/**
 * The API a part of a setup's return type stands for. A per-caller export is a factory of the API each caller
 * sees, so the factory's return type is the API; any other part is its own API.
 */
function apiOf(checker: ts.TypeChecker, part: ts.Type): ts.Type {
	const factory = checker
		.getPropertiesOfType(part)
		.find((property) => property.name.startsWith(CALLER_KEY));
	if (factory === undefined) return part;
	const [call] = checker.getSignaturesOfType(
		checker.getTypeOfSymbol(factory),
		ts.SignatureKind.Call,
	);
	return checker.getReturnTypeOfSignature(call as ts.Signature);
}

/**
 * The members of the value a default-exported entry's `setup` returns, by name and type. A promise is
 * awaited; `void` and `undefined` add nothing; a value that is not an object is one member, `(value)`.
 * A per-caller export contributes the API its factory builds.
 */
function exportedApis(
	program: ts.Program,
	file: string,
): { checker: ts.TypeChecker; apis: ts.Type[] } {
	const source = program.getSourceFile(file);
	if (!source) throw new Error(`${file} is not part of the program`);
	const exported = source.statements.find(ts.isExportAssignment);
	if (!exported) throw new Error(`${file} has no default export`);
	const checker = program.getTypeChecker();
	const entry = checker.getTypeAtLocation(exported.expression);
	const setup = entry.getProperty("setup");
	if (!setup) throw new Error(`${file}: the default export has no setup`);
	const [signature] = checker.getSignaturesOfType(
		checker.getTypeOfSymbol(setup),
		ts.SignatureKind.Call,
	);
	if (!signature) {
		throw new Error(
			`${file}: the default export's setup has no setup function`,
		);
	}
	const returned = checker.getReturnTypeOfSignature(signature);
	// The checker awaits every return type of a setup (a promise gives its value, a generic its `Awaited<T>`).
	const awaited = checker.getAwaitedType(returned) as ts.Type;
	const apis = (awaited.isUnion() ? awaited.types : [awaited])
		.map((part) => apiOf(checker, part))
		.filter(
			(api) => !(api.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)),
		);
	return { checker, apis };
}

export function exportMembers(
	program: ts.Program,
	file: string,
): Record<string, string> {
	const { checker, apis } = exportedApis(program, file);
	const print = (type: ts.Type) =>
		checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
	const members: Record<string, string> = {};
	for (const api of apis) {
		const properties = checker.getPropertiesOfType(api);
		if (properties.length === 0) {
			members["(value)"] = print(api);
			continue;
		}
		for (const property of properties) {
			members[property.name] = print(checker.getTypeOfSymbol(property));
		}
	}
	return members;
}

/**
 * Whether an exported member is marked `@deprecated`. The object `setup` returns has its own
 * properties, which do not carry the JSDoc of the value they were given, so a property written as
 * `name` or `name: identifier` is also checked on the variable it names.
 */
function isDeprecated(checker: ts.TypeChecker, property: ts.Symbol): boolean {
	const tagged = (symbol: ts.Symbol) =>
		symbol.getJsDocTags(checker).some((tag) => tag.name === "deprecated");
	if (tagged(property)) return true;
	const declaration = property.valueDeclaration;
	if (declaration === undefined) return false;
	let source: ts.Symbol | undefined;
	if (ts.isShorthandPropertyAssignment(declaration)) {
		source = checker.getShorthandAssignmentValueSymbol(declaration);
	} else if (
		ts.isPropertyAssignment(declaration) &&
		ts.isIdentifier(declaration.initializer)
	) {
		source = checker.getSymbolAtLocation(declaration.initializer);
	}
	if (source && source.flags & ts.SymbolFlags.Alias) {
		source = checker.getAliasedSymbol(source);
	}
	return source !== undefined && tagged(source);
}

/** Whether a settings key's schema, or the schema it wraps, carries `v.metadata({ deprecated: true })`. */
function markedDeprecatedSetting(schema: unknown): boolean {
	const node = schema as { pipe?: readonly unknown[]; wrapped?: unknown };
	const marked = (node.pipe ?? []).some(
		(action) =>
			(action as { metadata?: { deprecated?: unknown } }).metadata
				?.deprecated === true,
	);
	return (
		marked ||
		(node.wrapped !== undefined && markedDeprecatedSetting(node.wrapped))
	);
}

/**
 * The settings keys marked deprecated with `v.metadata({ deprecated: true })`, as
 * `settings.<scope>.entries.<key>`. The metadata of a pipe is not part of the snapshot, so marking a
 * key needs no bump; a scope that is not an object has no keys to mark.
 */
export function settingsDeprecations(settings: object | undefined): string[] {
	return Object.entries(settings ?? {}).flatMap(([scope, schema]) => {
		const entries =
			(schema as { entries?: Record<string, unknown> }).entries ?? {};
		return Object.entries(entries)
			.filter(([, child]) => markedDeprecatedSetting(child))
			.map(([key]) => `settings.${scope}.entries.${key}`);
	});
}

/** The names of the exported members (of `setup`'s value) that are marked `@deprecated`. */
export function exportDeprecations(
	program: ts.Program,
	file: string,
): string[] {
	const { checker, apis } = exportedApis(program, file);
	return apis.flatMap((api) =>
		checker
			.getPropertiesOfType(api)
			.filter((property) => isDeprecated(checker, property))
			.map((property) => property.name),
	);
}

/** A JSON value of a manifest section, or an empty object when the manifest has none. */
function section(value: unknown): Json {
	return serialize(value) ?? {};
}

/** A manifest entry without the members named in `omit`, in the JSON form of a snapshot. */
function withoutMembers(value: object, omit: readonly string[]): Json {
	return section(
		Object.fromEntries(
			Object.entries(value).filter(([key]) => !omit.includes(key)),
		),
	);
}

export type SnapshotInput = {
	manifest: PluginManifest;
	/** The server entry's file and its evaluated default export. */
	server?: { file: string; entry: SetupEntry };
	/** The client entry's file; only its types are read. */
	client?: { file: string };
	/** A program over every entry file (`exportMembers` reads them from it). */
	program: ts.Program;
};

/** The public-API snapshot of a plugin: exports, actions, events, permissions, hook points, slots, components, syntax, settings. */
export async function generateApiSnapshot(
	input: SnapshotInput,
): Promise<ApiSnapshot> {
	const { manifest, program } = input;
	const registered = input.server
		? await setupRegistrations(
				manifest.id,
				manifest.version,
				input.server.entry,
			)
		: { actions: {}, events: [] };
	// `deprecated` is recorded in the snapshot's own list, so it stays out of `api` (no bump to mark it).
	const hookPoints = (manifest.hookPoints ?? []).map((point) => [
		point.name,
		withoutMembers(point, ["deprecated"]),
	]);
	const offered = (list: readonly SurfaceDef[] = []) =>
		Object.fromEntries(
			list.map((def) => [def.name, withoutMembers(def, ["deprecated"])]),
		);
	const ruleParts = (list: readonly (RuleActionDef | RuleTriggerDef)[] = []) =>
		Object.fromEntries(
			list.map((part) => [part.id, withoutMembers(part, ["id", "label"])]),
		);
	const permissions = (manifest.permissions ?? []).map((permission) => [
		permission.id,
		withoutMembers(permission, ["id", "label", "deprecated"]),
	]);
	const deprecated = [
		...(input.server
			? exportDeprecations(program, input.server.file).map(
					(name) => `exports.server.${name}`,
				)
			: []),
		...(input.client
			? exportDeprecations(program, input.client.file).map(
					(name) => `exports.client.${name}`,
				)
			: []),
		...(["hookPoints", "slots", "components"] as const).flatMap((part) =>
			(manifest[part] ?? [])
				.filter((def) => def.deprecated === true)
				.map((def) => `${part}.${def.name}`),
		),
		...(manifest.permissions ?? [])
			.filter((permission) => permission.deprecated === true)
			.map((permission) => `permissions.${permission.id}`),
		...settingsDeprecations(manifest.settings),
	].sort();
	return {
		id: manifest.id,
		version: manifest.version,
		...(deprecated.length > 0 ? { deprecated } : {}),
		api: {
			exports: {
				server: input.server ? exportMembers(program, input.server.file) : {},
				client: input.client ? exportMembers(program, input.client.file) : {},
			},
			actions: registered.actions,
			events: Object.fromEntries(
				registered.events.map((name) => [name, "event"]),
			),
			permissions: Object.fromEntries(permissions),
			frontmatter: section(manifest.frontmatter),
			hookPoints: Object.fromEntries(hookPoints),
			slots: offered(manifest.slots),
			components: offered(manifest.components),
			ruleActions: ruleParts(manifest.ruleActions),
			ruleTriggers: ruleParts(manifest.ruleTriggers),
			syntax: section(manifest.syntax),
			settings: section(manifest.settings),
		},
	};
}
