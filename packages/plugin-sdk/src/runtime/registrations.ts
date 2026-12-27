/*
 * What a plugin's `setup` registers on the server: actions (`ctx.actions`), HTTP routes (`ctx.routes`),
 * jobs (`ctx.jobs`) and events (`ctx.events`). Registrations are configuration, built the same way on
 * every instance; what runs is decided by `isActive`, so a disabled plugin's actions, routes, jobs and
 * events do nothing. Names are checked when they are registered, and a duplicate or conflicting name
 * is an error, so a plugin cannot silently replace another's.
 */
import type {
	ActionDef,
	EventHandle,
	HttpMethod,
	PluginDb,
	PluginId,
	JsonRouteDef,
	RouteDeclaration,
	RouteContext,
	SitemapSource,
} from "../index.ts";
import * as v from "valibot";
import type { GenericSchema } from "valibot";
import { Temporal } from "../time/index.ts";
import {
	type EnqueueOptions,
	JOB_NAME_PATTERN,
	type JobDefinition,
	type JobName,
} from "./jobs.ts";
import type { IdentityAssign } from "../syntax/types.ts";
import type { AvailabilityActor } from "../plugin/context.ts";
import {
	DATASET_OWNER_KINDS,
	type DatasetDefinition,
} from "../plugin/datasets.ts";
import type { ViewDefinition, Views } from "../plugin/views.ts";
import type { Live, LiveTopicDefinition } from "../plugin/live.ts";
import { liveKey } from "./live.ts";

/** A predicate of `ctx.availability.define`. */
export type AvailabilityPredicate = (
	actor: AvailabilityActor,
) => boolean | Promise<boolean>;
import { OUTBOX_NAME_PATTERN } from "./outbox.ts";

export class RegistrationError extends Error {}

/** A name of an availability: lowercase words, digits and dashes, as a plugin writes it in code. */
const AVAILABILITY_NAME = /^[a-z][a-z0-9-]{0,62}$/;

/** A name of a dataset: lowercase words, digits and dashes, as for availabilities. */
const DATASET_NAME = /^[a-z][a-z0-9-]{0,62}$/;

const ACTION_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const EVENT_NAME = /^[a-z][a-z0-9.-]*$/;
const JOB_LOCAL_NAME = /^[a-z][a-z0-9-]*$/;
const ROUTE_LITERAL = /^[a-z0-9][a-z0-9._-]*$/;
const ROUTE_PARAM = /^:[a-zA-Z][a-zA-Z0-9]*$/;
const METHODS: readonly HttpMethod[] = [
	"GET",
	"POST",
	"PUT",
	"PATCH",
	"DELETE",
];

/** The retry policy of plugin jobs: the same as the host's relay job. */
export const PLUGIN_JOB_RETRY = {
	limit: 5,
	delaySeconds: 5,
	backoff: true,
	maxDelaySeconds: 300,
};

export type AnyAction = ActionDef<GenericSchema, GenericSchema>;

export type RegisteredAction = {
	plugin: PluginId;
	name: string;
	def: AnyAction;
};

/** A route path segment: a literal, or a named parameter (`:id`). */
export type Segment = { literal: string } | { param: string };

/** A route's definition as it is kept: `body` says what its handler takes, which only the plugin's types know. */
export type RegisteredRouteDef = Pick<
	JsonRouteDef<GenericSchema, GenericSchema>,
	"input" | "output" | "permission" | "auth" | "resource"
> & {
	body?: "json" | "raw" | "form";
	maxBytes?: number;
	handler(input: unknown, ctx: RouteContext): unknown;
};

export type RegisteredRoute = {
	plugin: PluginId;
	method: HttpMethod;
	path: string;
	segments: readonly Segment[];
	route: RegisteredRouteDef;
};

export type RouteMatch = {
	route: RegisteredRoute;
	params: Record<string, string>;
};

export type RegisteredJob = {
	plugin: PluginId;
	name: JobName;
	definition: JobDefinition;
};

/** The loader a plugin defined for the views of one of its block types. */
export type RegisteredView = {
	plugin: PluginId;
	lang: string;
	definition: ViewDefinition;
};

/** A topic that pages can listen to, by its full name (`<plugin>/<topic>`). */
export type RegisteredLiveTopic = {
	plugin: PluginId;
	topic: string;
	definition: LiveTopicDefinition;
};

export type RegisteredSitemapSource = {
	plugin: PluginId;
	source: SitemapSource;
};

const SITEMAP_SOURCE_ID = /^[a-z0-9][a-z0-9-]*$/;
const LIVE_TOPIC_NAME = /^[a-z][a-z0-9-]*$/;

export type RegistrationDeps = {
	/** Whether the plugin is enabled and set up on this instance (the plugin registry decides). */
	isActive(plugin: PluginId): boolean;
	/** Records an event the plugin emits, in the plugin's transaction. */
	recordEvent(
		tx: PluginDb,
		event: { name: string; payload: unknown },
	): Promise<unknown>;
	/** Subscribes the webhook subsystem to an event name, so webhooks receive the plugin's events. */
	subscribeEvent(eventName: string): void;
	/** Tells the live connections of every instance about a change, when the plugin's transaction commits. */
	signalLive(tx: PluginDb, key: string): Promise<void>;
	/** Runs a job's handler at system level (`acting.ts`). */
	asSystem<T>(fn: () => T): T;
	/** Cancels the queued jobs of one job under a key (`jobs().cancelQueued`). */
	cancelQueued(name: JobName, key: string): Promise<number>;
	/** The queue's enqueue (`jobs().enqueue`): the job's name, payload and options. */
	enqueue(
		name: JobName,
		payload: object,
		options: EnqueueOptions<never>,
	): Promise<unknown>;
};

/** The server registrations of one plugin: the parts of its server context that register things. */
export type PluginRegistrations = {
	actions: { define(name: string, def: AnyAction): void };
	routes: {
		add(declaration: RouteDeclaration<GenericSchema, GenericSchema>): void;
	};
	jobs: {
		define(name: string, handler: (payload: never) => Promise<void>): void;
		enqueue(
			name: string,
			payload: object,
			options?: { key?: string; startAfter?: Temporal.Instant },
		): Promise<void>;
		cancel(
			name: string,
			options: { key: string },
		): Promise<{ cancelled: number }>;
	};
	events: {
		define<S extends GenericSchema>(
			name: string,
			schema: S,
		): EventHandle<v.InferOutput<S>>;
	};
	sitemap: { register(source: SitemapSource): void };
	identity: { assign(handler: IdentityAssign): void };
	availability: {
		define(name: string, predicate: AvailabilityPredicate): void;
	};
	datasets: { register(definition: DatasetDefinition): void };
	views: Views;
	live: Live;
};

/** Where a data set comes from: a plugin, or core itself (its accounts, protocols, …; ADR 0073). */
export type DatasetSource = PluginId | "core";

/** One data set, by its key (`<plugin>/<name>`, or `core/<name>` for core's own). */
export type RegisteredDataset<Source extends DatasetSource = PluginId> = {
	key: string;
	plugin: Source;
	definition: DatasetDefinition;
};

/** One of a plugin's availability predicates, by its answer key (`<plugin>/<name>`). */
export type RegisteredAvailability = {
	key: string;
	plugin: PluginId;
	predicate: AvailabilityPredicate;
};

export type Registrations = {
	/**
	 * The plugin's registrations. With `declared` (the action names of its server entry), an action outside
	 * that list is refused.
	 */
	registrar(
		plugin: PluginId,
		declared?: readonly string[],
	): PluginRegistrations;
	/** The declared actions that the plugin's setup did not define. */
	missingActions(plugin: PluginId, declared: readonly string[]): string[];
	/** The action a plugin registered, when the plugin is active. */
	action(plugin: PluginId, name: string): RegisteredAction | undefined;
	/** The route matching a method and the path segments below the plugin's mount point, when active. */
	match(
		plugin: PluginId,
		method: HttpMethod,
		segments: readonly string[],
	): RouteMatch | undefined;
	/** Everything the plugin registered that answers readers, when it is active. */
	surfaces(plugin: PluginId): {
		actions: RegisteredAction[];
		routes: RegisteredRoute[];
		views: RegisteredView[];
		live: RegisteredLiveTopic[];
	};
	/** The topic with this full name, when its plugin is active. */
	liveTopic(topic: string): RegisteredLiveTopic | undefined;
	/** The sitemap sources of the active plugins. */
	sitemapSources(): RegisteredSitemapSource[];
	/** The routes of the active plugins, for the REST API's OpenAPI document. */
	activeRoutes(): RegisteredRoute[];
	/** The job handlers of every registered plugin job, for the queue's definitions at startup. */
	jobDefinitions(): JobDefinition[];
	/** The server part of an identity owner or attach of an active plugin, if it registered one. */
	identityAssignOf(plugin: PluginId): IdentityAssign | undefined;
	/** The availability predicates of the active plugins. */
	availabilityPredicates(): RegisteredAvailability[];
	/** The data sets of the active plugins, in the order they were registered. */
	datasets(): RegisteredDataset[];
	/** What loads the data of a plugin's blocks of a type where a protocol is read, when the plugin is active. */
	view(plugin: PluginId, lang: string): ViewDefinition | undefined;
	/** The data set under a key (`<plugin>/<name>`), when its plugin is active. */
	dataset(key: string): RegisteredDataset | undefined;
	/** Drops a plugin's registrations, before its `setup` runs again (hot reload, re-enable). */
	forget(plugin: PluginId): void;
};

/** What is wrong with a dataset definition, as the end of a sentence; `undefined` when nothing is. */
function datasetProblem(definition: DatasetDefinition): string | undefined {
	if (!DATASET_NAME.test(definition.name)) return "is not a lowercase name";
	const { owners } = definition;
	if (owners.length === 0) return "names no owner kind";
	if (owners.some((kind) => !DATASET_OWNER_KINDS.includes(kind))) {
		return "names an unknown owner kind";
	}
	if (new Set(owners).size !== owners.length) {
		return "names an owner kind twice";
	}
	if (
		!Number.isSafeInteger(definition.schemaVersion) ||
		definition.schemaVersion < 1
	) {
		return "has a schema version that is not a positive integer";
	}
	const effect = definition.purge?.effect;
	if (effect !== undefined && effect !== "delete" && effect !== "forget") {
		return "has an unknown purge effect";
	}
	if (effect === "forget" && !owners.includes("person")) {
		return "forgets without the owner kind person";
	}
	return undefined;
}

/** Parses a route path like `/items/:id` into segments; throws for a malformed path. */
export function parseRoutePath(path: string): Segment[] {
	if (!path.startsWith("/")) {
		throw new RegistrationError(`A route path starts with "/": "${path}"`);
	}
	const parts = path.slice(1).split("/");
	if (path === "/" || parts.some((part) => part === "")) {
		return path === "/" ? [] : invalidPath(path);
	}
	return parts.map((part): Segment => {
		if (ROUTE_PARAM.test(part)) return { param: part.slice(1) };
		if (ROUTE_LITERAL.test(part)) return { literal: part };
		return invalidPath(path);
	});
}

function invalidPath(path: string): never {
	throw new RegistrationError(
		`The route path "${path}" has a segment that is neither a name nor a :parameter`,
	);
}

/** Two paths conflict when they have the same method and shape: same length, same literals in place. */
function sameShape(a: readonly Segment[], b: readonly Segment[]): boolean {
	return (
		a.length === b.length &&
		a.every((segment, i) => {
			const other = b[i]!;
			if ("param" in segment) return "param" in other;
			return "literal" in other && other.literal === segment.literal;
		})
	);
}

function matchSegments(
	pattern: readonly Segment[],
	segments: readonly string[],
): Record<string, string> | undefined {
	if (pattern.length !== segments.length) return undefined;
	const params: Record<string, string> = {};
	for (const [i, segment] of pattern.entries()) {
		const value = segments[i]!;
		if ("param" in segment) {
			if (value === "") return undefined;
			params[segment.param] = value;
		} else if (segment.literal !== value) {
			return undefined;
		}
	}
	return params;
}

/**
 * Refuses a body a route cannot have, one that is read whole without a limit, and a resource that nothing would be
 * checked against.
 */
function checkRoute(
	name: string,
	method: HttpMethod,
	{
		body = "json",
		maxBytes,
		permission,
		resource,
	}: {
		body?: string;
		maxBytes?: number;
		permission?: string;
		resource?: unknown;
	},
): void {
	if (resource !== undefined && permission === undefined) {
		throw new RegistrationError(
			`${name} names a resource, but no permission that is checked against it`,
		);
	}
	if (!["json", "raw", "form"].includes(body)) {
		throw new RegistrationError(`${name} has the unknown body "${body}"`);
	}
	if (body === "json") return;
	if (method === "GET") {
		throw new RegistrationError(`${name} has a body, which a GET never has`);
	}
	if (!Number.isSafeInteger(maxBytes) || maxBytes! < 1) {
		throw new RegistrationError(
			`${name} needs the size of its largest body in bytes (maxBytes)`,
		);
	}
}

/** Creates the registrations: one instance per process, built at startup from the plugins' setup. */
export function createRegistrations(deps: RegistrationDeps): Registrations {
	const actions = new Map<string, RegisteredAction>();
	const routes: RegisteredRoute[] = [];
	const jobs = new Map<string, RegisteredJob>();
	const events = new Set<string>();
	const sitemaps: RegisteredSitemapSource[] = [];
	const identities = new Map<PluginId, IdentityAssign>();
	const availabilities = new Map<string, RegisteredAvailability>();
	const datasets = new Map<string, RegisteredDataset>();
	const views = new Map<string, RegisteredView>();
	const liveTopics = new Map<string, RegisteredLiveTopic>();

	const active = (plugin: PluginId) => deps.isActive(plugin);

	function registrar(
		plugin: PluginId,
		declared?: readonly string[],
	): PluginRegistrations {
		const ownJobs = (name: string): RegisteredJob | undefined =>
			jobs.get(`${plugin}/${name}`);
		return {
			actions: {
				define(name, def) {
					if (!ACTION_NAME.test(name)) {
						throw new RegistrationError(
							`Action "${name}" of ${plugin} must be a name with letters, digits and hyphens`,
						);
					}
					if (declared && !declared.includes(name)) {
						throw new RegistrationError(
							`Action "${name}" of ${plugin} is not declared in its server entry`,
						);
					}
					if (def.protocol !== undefined && def.meetingType !== undefined) {
						throw new RegistrationError(
							`Action "${name}" of ${plugin} names both a protocol and a meeting type; it may name one`,
						);
					}
					if (def.audit) {
						throw new RegistrationError(
							`Action "${name}" of ${plugin} asks for audit entries, which actions do not write yet`,
						);
					}
					const key = `${plugin}/${name}`;
					if (actions.has(key)) {
						throw new RegistrationError(`Action ${key} is already registered`);
					}
					actions.set(key, { plugin, name, def });
				},
			},
			routes: {
				add(declaration) {
					const { method, path, ...route } = declaration;
					if (!METHODS.includes(method)) {
						throw new RegistrationError(`Unknown HTTP method "${method}"`);
					}
					checkRoute(`Route ${method} ${path} of ${plugin}`, method, route);
					const segments = parseRoutePath(path);
					const clash = routes.find(
						(other) =>
							other.plugin === plugin &&
							other.method === method &&
							sameShape(other.segments, segments),
					);
					if (clash) {
						throw new RegistrationError(
							`Route ${method} ${path} of ${plugin} conflicts with ${clash.path}`,
						);
					}
					routes.push({
						plugin,
						method,
						path,
						segments,
						route: route as RegisteredRouteDef,
					});
				},
			},
			jobs: {
				define(name, handler) {
					if (!JOB_LOCAL_NAME.test(name)) {
						throw new RegistrationError(
							`Job "${name}" of ${plugin} must be a name with lowercase letters, digits and hyphens`,
						);
					}
					const full = `${plugin}/${name}`;
					if (!JOB_NAME_PATTERN.test(full) || jobs.has(full)) {
						throw new RegistrationError(
							`Job ${full} is invalid or already registered`,
						);
					}
					const definition: JobDefinition = {
						name: full as JobName,
						keyed: true,
						retry: PLUGIN_JOB_RETRY,
						handler: async (data) => {
							// A job of a plugin that was disabled since it was queued does nothing.
							if (!active(plugin)) return;
							await deps.asSystem(() => handler(data as never));
						},
					};
					jobs.set(full, { plugin, name: full as JobName, definition });
				},
				async enqueue(name, payload, options = {}) {
					const registered = ownJobs(name);
					if (!registered) {
						throw new RegistrationError(
							`Job "${name}" is not defined by ${plugin}`,
						);
					}
					const queueOptions: EnqueueOptions<never> = {
						...(options.key !== undefined ? { singletonKey: options.key } : {}),
						...(options.startAfter !== undefined
							? { delay: Temporal.Now.instant().until(options.startAfter) }
							: {}),
					};
					await deps.enqueue(registered.name, payload, queueOptions);
				},
				async cancel(name, options) {
					const registered = ownJobs(name);
					if (!registered) {
						throw new RegistrationError(
							`Job "${name}" is not defined by ${plugin}`,
						);
					}
					return {
						cancelled: await deps.cancelQueued(registered.name, options.key),
					};
				},
			},
			sitemap: {
				register(source) {
					if (!SITEMAP_SOURCE_ID.test(source.id)) {
						throw new RegistrationError(
							`Sitemap source "${source.id}" of ${plugin} must be lowercase letters, digits and hyphens`,
						);
					}
					if (
						sitemaps.some(
							(entry) =>
								entry.plugin === plugin && entry.source.id === source.id,
						)
					) {
						throw new RegistrationError(
							`Sitemap source ${plugin}/${source.id} is already registered`,
						);
					}
					sitemaps.push({ plugin, source });
				},
			},
			identity: {
				assign(handler) {
					if (identities.has(plugin)) {
						throw new RegistrationError(
							`${plugin} registered its identity handler twice`,
						);
					}
					identities.set(plugin, handler);
				},
			},
			availability: {
				define(name, predicate) {
					if (!AVAILABILITY_NAME.test(name)) {
						throw new RegistrationError(
							`${plugin} registered the availability "${name}", which is not a lowercase name`,
						);
					}
					const key = `${plugin}/${name}`;
					if (availabilities.has(key)) {
						throw new RegistrationError(
							`${plugin} registered the availability "${name}" twice`,
						);
					}
					availabilities.set(key, { key, plugin, predicate });
				},
			},
			datasets: {
				register(definition) {
					const key = `${plugin}/${definition.name}`;
					const problem = datasetProblem(definition);
					if (problem !== undefined) {
						throw new RegistrationError(
							`${plugin} registered the dataset "${definition.name}", which ${problem}`,
						);
					}
					if (datasets.has(key)) {
						throw new RegistrationError(
							`${plugin} registered the dataset "${definition.name}" twice`,
						);
					}
					datasets.set(key, { key, plugin, definition });
				},
			},
			views: {
				define(lang, definition) {
					const key = `${plugin}/${lang}`;
					if (views.has(key)) {
						throw new RegistrationError(
							`${plugin} defined the view of "${lang}" twice`,
						);
					}
					views.set(key, { plugin, lang, definition });
				},
			},
			live: {
				define(name, definition) {
					const topic = `${plugin}/${name}`;
					if (!LIVE_TOPIC_NAME.test(name) || liveTopics.has(topic)) {
						throw new RegistrationError(
							`The live topic "${name}" of ${plugin} is not a lowercase name, or it is already defined`,
						);
					}
					liveTopics.set(topic, {
						plugin,
						topic,
						definition: definition as unknown as LiveTopicDefinition,
					});
				},
				async notify(tx, name, params) {
					const topic = `${plugin}/${name}`;
					const registered = liveTopics.get(topic);
					if (!registered) {
						throw new RegistrationError(
							`The live topic "${name}" is not defined by ${plugin}`,
						);
					}
					const key = liveKey(
						topic,
						v.parse(registered.definition.params, params),
					);
					if (key === undefined) {
						throw new RegistrationError(
							`The params of the live topic "${name}" of ${plugin} are not a few plain values`,
						);
					}
					await deps.signalLive(tx, key);
				},
			},
			events: {
				define(name, schema) {
					if (!EVENT_NAME.test(name)) {
						throw new RegistrationError(
							`Event "${name}" of ${plugin} must be lowercase letters, digits, dots and hyphens`,
						);
					}
					const full = `${plugin}/${name}`;
					if (!OUTBOX_NAME_PATTERN.test(full) || events.has(full)) {
						throw new RegistrationError(
							`Event ${full} is invalid or already defined`,
						);
					}
					events.add(full);
					deps.subscribeEvent(full);
					return {
						async emit(tx: PluginDb, payload) {
							const parsed = v.parse(schema, payload);
							await deps.recordEvent(tx, { name: full, payload: parsed });
						},
					};
				},
			},
		};
	}

	return {
		registrar,
		missingActions: (plugin, declared) =>
			declared.filter((name) => !actions.has(`${plugin}/${name}`)),
		action(plugin, name) {
			if (!active(plugin)) return undefined;
			return actions.get(`${plugin}/${name}`);
		},
		match(plugin, method, segments) {
			if (!active(plugin)) return undefined;
			let best: RouteMatch | undefined;
			for (const route of routes) {
				if (route.plugin !== plugin || route.method !== method) continue;
				const params = matchSegments(route.segments, segments);
				if (!params) continue;
				// A literal outranks a parameter: the route with more literal segments wins.
				const literals = route.segments.filter((s) => "literal" in s).length;
				const bestLiterals =
					best?.route.segments.filter((s) => "literal" in s).length ?? -1;
				if (literals > bestLiterals) best = { route, params };
			}
			return best;
		},
		surfaces(plugin) {
			if (!active(plugin)) {
				return { actions: [], routes: [], views: [], live: [] };
			}
			return {
				actions: [...actions.values()].filter((a) => a.plugin === plugin),
				routes: routes.filter((r) => r.plugin === plugin),
				views: [...views.values()].filter((view) => view.plugin === plugin),
				live: [...liveTopics.values()].filter((t) => t.plugin === plugin),
			};
		},
		liveTopic(topic) {
			const entry = liveTopics.get(topic);
			return entry !== undefined && active(entry.plugin) ? entry : undefined;
		},
		sitemapSources: () => sitemaps.filter((entry) => active(entry.plugin)),
		activeRoutes: () => routes.filter((entry) => active(entry.plugin)),
		identityAssignOf: (plugin) =>
			active(plugin) ? identities.get(plugin) : undefined,
		availabilityPredicates: () =>
			[...availabilities.values()].filter((entry) => active(entry.plugin)),
		datasets: () =>
			[...datasets.values()].filter((entry) => active(entry.plugin)),
		dataset(key) {
			const entry = datasets.get(key);
			return entry !== undefined && active(entry.plugin) ? entry : undefined;
		},
		view: (plugin, lang) =>
			active(plugin) ? views.get(`${plugin}/${lang}`)?.definition : undefined,
		jobDefinitions: () => [...jobs.values()].map((job) => job.definition),
		forget(plugin) {
			for (const key of [...actions.keys()]) {
				if (key.startsWith(`${plugin}/`)) actions.delete(key);
			}
			for (const key of [...jobs.keys()]) {
				if (key.startsWith(`${plugin}/`)) jobs.delete(key);
			}
			for (const key of [...events]) {
				if (key.startsWith(`${plugin}/`)) events.delete(key);
			}
			for (let i = sitemaps.length - 1; i >= 0; i--) {
				if (sitemaps[i]!.plugin === plugin) sitemaps.splice(i, 1);
			}
			for (let i = routes.length - 1; i >= 0; i--) {
				if (routes[i]!.plugin === plugin) routes.splice(i, 1);
			}
			identities.delete(plugin);
			for (const key of [...availabilities.keys()]) {
				if (key.startsWith(`${plugin}/`)) availabilities.delete(key);
			}
			for (const [key, entry] of [...datasets]) {
				if (entry.plugin === plugin) datasets.delete(key);
			}
			for (const [key, entry] of [...views]) {
				if (entry.plugin === plugin) views.delete(key);
			}
			for (const [key, entry] of [...liveTopics]) {
				if (entry.plugin === plugin) liveTopics.delete(key);
			}
		},
	};
}
