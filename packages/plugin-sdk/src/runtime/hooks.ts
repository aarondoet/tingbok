/*
 * The hooks engine (docs/adr/0033-hooks-engine.md). Core and plugins register handlers
 * for hook points; core fires them through `run` (or the typed entry points the call sites use).
 *
 * - Order: core first, then the active plugins in dependency order (`activeOrder`), then `priority`
 *   (lower first), then registration order. A plugin that is not active has no hooks running.
 * - `context`: each `run` creates one empty mutable context object (`HookContext`). `before` handlers
 *   get it as their second argument and `wrap` handlers as their third, so handlers that run earlier can
 *   leave values for later ones without them entering the payload. A run with `inner` on a point that
 *   permits both modes runs the `before` handlers first, then the `wrap` chain, with the same object.
 *   `resolve` and `collect` handlers get no context, and `after` handlers get the ID of their event instead.
 * - `before`: handlers return partial patches, merged in order; `HookAbort` vetoes. A timeout or
 *   any other error propagates, so the operation fails before it changes anything.
 * - `after`: the event is recorded in the caller's transaction (outbox `emit`) and each handler is an
 *   outbox handler: delivered after commit, at least once, retried, dead-lettered after the last
 *   attempt. Errors never reach the user action.
 * - `wrap`: around-advice; the first handler in order is the outermost.
 * - `collect`: every handler's result other than `undefined` is kept, in order (mention providers). A
 *   handler that throws or times out is logged and skipped, as for `resolve`.
 * - `resolve`: the first handler returning something other than `undefined` wins. A handler that
 *   throws or times out is logged and skipped, so one plugin cannot break a resolution.
 * - `permission.check` (`denies`): deny-only and synchronous. Every handler runs; `false` denies;
 *   a handler that throws, times out or returns a promise denies too (fail closed).
 *
 * The registrations are configuration, identical on every instance (set up at startup); what runs is
 * decided by `activeOrder`, which the plugin registry supplies, so no per-instance state changes what
 * a request does by itself.
 */
import type { Logger } from "../log/index.ts";
import type { PluginId } from "../plugin/id.ts";
import {
	type CoreHookPoints,
	type HookMode,
	type HookOptions,
	type HookPointRef,
	type Hooks,
	type RunOptions,
	HookAbort,
} from "../plugin/hooks.ts";
import * as v from "valibot";

/** How long a handler may take before it is abandoned (per call; a per-call guard, not business state). */
export const HOOK_TIMEOUT_MS = 5000;

/** Core's owner in registrations and traces. */
export type Owner = PluginId | "core";

/** A point's name: a core point (`user.created`) or a plugin's point (`builtin:todos/todo.created`). */
export type PointKey = string;

const ALL_MODES: readonly HookMode[] = [
	"before",
	"after",
	"wrap",
	"resolve",
	"collect",
];

const POINT_NAME = /^[a-z0-9][a-z0-9.-]*$/;
const HANDLER_ID = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Core points whose payload is about one plugin: an `after` handler of a plugin receives the event only when
 * that plugin is the subject or one it declares as a dependency. The value is the payload field naming the plugin.
 */
const SUBJECT_FIELD: Partial<Record<keyof CoreHookPoints, string>> = {
	"settings.changed": "pluginId",
};

/**
 * The `before` points that go on when a handler crashes or takes too long: only a deliberate `HookAbort` refuses
 * them. A broken plugin could otherwise keep everybody out, or keep an admin from switching it off.
 */
const OPEN_POINTS: ReadonlySet<PointKey> = new Set([
	"auth.login",
	"plugin.disable",
]);

/** The modes of every core point (the SDK types them; this table is what the engine checks at runtime). */
export const CORE_MODES: Record<keyof CoreHookPoints, readonly HookMode[]> = {
	"protocol.create": ["before", "after"],
	"protocol.update-meta": ["after"],
	"protocol.before-publish": ["before"],
	"protocol.publish": ["before", "after"],
	"protocol.unpublish": ["before", "after"],
	"protocol.status-change": ["after"],
	"protocol.delete": ["before", "after"],
	"protocol.before-compile": ["before"],
	"protocol.compiled": ["after"],
	"document.before-store": ["before"],
	"group.changed": ["after"],
	"document.indexed": ["after"],
	"document.draft-saved": ["after"],
	"agenda.lock": ["before"],
	"type.save": ["before", "after"],
	"type.access-changed": ["after"],
	"rule.fire": ["before", "after"],
	"rule.action": ["after"],
	"export.pdf.context": ["before"],
	"export.pdf.block": ["wrap"],
	"export.pdf.section": ["collect"],
	"export.publish.extra": ["before"],
	"time.timezone": ["resolve"],
	"webhook.dispatch": ["before"],
	"auth.login": ["before", "after"],
	"permission.check": ["resolve"],
	"attachment.upload": ["before", "after"],
	"attachment.delete": ["after"],
	"plugin.enable": ["before", "after"],
	"plugin.disable": ["before", "after"],
	"settings.changed": ["after"],
	"user.created": ["after"],
	"user.updated": ["after"],
	"user.deleted": ["after"],
	"mention.resolve": ["collect"],
	"mention.suggest": ["collect"],
	"lint.directory": ["collect"],
	"lint.occurrences": ["collect"],
	"protocol.badges": ["collect"],
	"seo.indexing": ["resolve"],
	"seo.head": ["wrap"],
	"seo.robots-txt": ["wrap"],
	"seo.indexing-changed": ["after"],
};

/** A thrown error for a handler that did not finish within the timeout. */
export class HookTimeoutError extends Error {
	constructor(
		readonly point: PointKey,
		readonly owner: Owner,
		readonly handlerId: string,
		readonly timeoutMs: number,
	) {
		super(
			`Hook ${point} handler ${owner}#${handlerId} did not finish within ${timeoutMs} ms`,
		);
		this.name = "HookTimeoutError";
	}
}

/** The outbox event name of a point: `core:<point>`, or the plugin's point with its `/` as a dot. */
export function eventName(point: PointKey): string {
	return point.includes("/") ? point.replace("/", ".") : `core:${point}`;
}

type Registration = {
	owner: Owner;
	point: PointKey;
	mode: HookMode;
	id: string;
	priority: number;
	seq: number;
	handler: (...args: unknown[]) => unknown;
};

/** What one handler of a collect point answered, and whose handler it is. */
export type Answer = { owner: Owner; value: unknown };

/** The part of the record of who acts (`acting.ts`, which needs Node) that calling a handler takes. */
export type HandlerActing = {
	asSystem<T>(fn: () => T): T;
	bind<P extends unknown[], T>(fn: (...args: P) => T): (...args: P) => T;
};

export type HookEngineDeps<Tx> = {
	/** The plugins that run, dependencies first. A plugin not listed has no active hooks. */
	activeOrder: () => readonly PluginId[];
	/**
	 * Registers an `after` handler with the outbox under its name, once: `deliver` runs for each
	 * event of `event` (the outbox calls it with the payload, the attempt number and the event's ID).
	 */
	afterHandler(
		name: string,
		event: string,
		deliver: (
			payload: unknown,
			attempt: number,
			eventId: string,
		) => Promise<void>,
	): void;
	/** Records an event in the caller's transaction. */
	emit: (tx: Tx, event: { name: string; payload: unknown }) => Promise<unknown>;
	/** The modes a plugin's point declares in its manifest, or undefined when it declares none. */
	pluginPointModes?: (point: PointKey) => readonly HookMode[] | undefined;
	/**
	 * The plugins a plugin declares as dependencies, of any kind: the producers whose events it may observe
	 * (`after` handlers on `<ns>:<name>/<event>`). A plugin always observes its own events too.
	 */
	dependenciesOf: (plugin: PluginId) => readonly PluginId[];
	/**
	 * Who the handlers act for: every handler runs at system level, and the code a wrap point goes around
	 * runs for whoever fired the point.
	 */
	acting: HandlerActing;
	/** The per-call timeout (default `HOOK_TIMEOUT_MS`). */
	timeoutMs?: number;
	log: Pick<Logger, "debug" | "info" | "warn" | "error">;
	/** The attempts after which an `after` handler is dead (the outbox's retry limit). */
	retryLimit: number;
	/** Called when an `after` handler fails for the last time; its delivery is dead. */
	onDeadLetter?: (details: {
		point: PointKey;
		owner: Owner;
		handler: string;
		error: string;
	}) => void | Promise<void>;
};

/** A hook point handle, a core point's name or a plugin's point name. */
type PointArg = PointKey | HookPointRef<unknown, HookMode, unknown>;

function keyOf(point: PointArg): PointKey {
	return typeof point === "string" ? point : point.name;
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function dotted(value: string): string {
	return value.replace(/[:/]/g, ".");
}

/** The outbox handler name of one `after` registration: stable, since it keys the deliveries. */
function handlerName(owner: Owner, point: PointKey, id: string): string {
	return `hook:${dotted(owner)}.${dotted(point)}.${id}`;
}

/**
 * `pluginPointModes` for an engine: the modes each installed manifest declares for its `hookPoints`
 * (`<id>/<name>`), or `undefined` for a point nobody declared. `manifests` is read at each call, so
 * a list that changes (plugins enabled later) is followed.
 */
export function pointModesFrom(
	manifests: () => Iterable<{
		id: string;
		hookPoints?: readonly { name: string; modes?: readonly HookMode[] }[];
	}>,
): (point: PointKey) => readonly HookMode[] | undefined {
	return (point) => {
		const slash = point.indexOf("/");
		const id = point.slice(0, slash);
		const name = point.slice(slash + 1);
		for (const manifest of manifests()) {
			if (manifest.id !== id) continue;
			return manifest.hookPoints?.find((entry) => entry.name === name)?.modes;
		}
		return undefined;
	};
}

/**
 * `dependenciesOf` for an engine: the plugins each installed manifest declares as a dependency, of any
 * kind. `manifests` is read at each call, as for `pointModesFrom`.
 */
export function dependenciesFrom(
	manifests: () => Iterable<{
		id: string;
		dependencies?: {
			required?: Record<string, string>;
			optional?: Record<string, string>;
			recommended?: Record<string, string>;
		};
	}>,
): (plugin: PluginId) => readonly PluginId[] {
	return (plugin) => {
		for (const manifest of manifests()) {
			if (manifest.id !== plugin) continue;
			const declared = manifest.dependencies ?? {};
			return [
				...Object.keys(declared.required ?? {}),
				...Object.keys(declared.optional ?? {}),
				...Object.keys(declared.recommended ?? {}),
			] as PluginId[];
		}
		return [];
	};
}

export function createHookEngine<Tx>(deps: HookEngineDeps<Tx>) {
	const timeoutMs = deps.timeoutMs ?? HOOK_TIMEOUT_MS;
	const { acting, log } = deps;
	const registrations: Registration[] = [];
	/** The `after` registrations by outbox handler name; a removed plugin's entries are dropped. */
	const afterByHandler = new Map<string, Registration>();
	const definitions = new Map<PointKey, { schema: v.GenericSchema }>();
	const counters = new Map<Owner, Map<PointKey, number>>();
	let seq = 0;

	const modesOf = (point: PointKey): readonly HookMode[] | undefined =>
		point.includes("/")
			? deps.pluginPointModes?.(point)
			: CORE_MODES[point as keyof CoreHookPoints];

	/** Owner ranks: core first (-1), then the active plugins by dependency order. */
	function ranks(): Map<Owner, number> {
		const ranked = new Map<Owner, number>([["core", -1]]);
		deps.activeOrder().forEach((id, index) => {
			ranked.set(id, index);
		});
		return ranked;
	}

	/** The registrations of a point that run now, in the order they run. */
	function active(point: PointKey, mode: HookMode): Registration[] {
		const rank = ranks();
		return registrations
			.filter((r) => r.point === point && r.mode === mode && rank.has(r.owner))
			.sort(
				(a, b) =>
					rank.get(a.owner)! - rank.get(b.owner)! ||
					a.priority - b.priority ||
					a.seq - b.seq,
			);
	}

	function isActive(owner: Owner): boolean {
		return owner === "core" || deps.activeOrder().includes(owner);
	}

	function defaultId(owner: Owner, point: PointKey): string {
		const perOwner = counters.get(owner) ?? new Map<PointKey, number>();
		counters.set(owner, perOwner);
		const next = (perOwner.get(point) ?? 0) + 1;
		perOwner.set(point, next);
		return `h${next}`;
	}

	function trace(
		reg: Registration,
		outcome: "ok" | "aborted" | "timeout" | "error" | "skipped",
		started: number,
	): void {
		log.debug(
			{
				hook: reg.point,
				mode: reg.mode,
				owner: reg.owner,
				handler: reg.id,
				outcome,
				ms: Math.round(performance.now() - started),
			},
			"Hook ran",
		);
	}

	/** Runs one handler call with the timeout applied. A sync throw becomes a rejection. */
	async function guarded<T>(
		reg: Registration,
		call: () => T | Promise<T>,
	): Promise<T> {
		const started = performance.now();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timedOut = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				reject(new HookTimeoutError(reg.point, reg.owner, reg.id, timeoutMs));
			}, timeoutMs);
		});
		try {
			const result = await Promise.race([
				Promise.resolve().then(() => acting.asSystem(call)),
				timedOut,
			]);
			trace(reg, "ok", started);
			return result;
		} catch (error) {
			trace(
				reg,
				error instanceof HookAbort
					? "aborted"
					: error instanceof HookTimeoutError
						? "timeout"
						: "error",
				started,
			);
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}

	function add(
		owner: Owner,
		point: PointKey,
		mode: HookMode,
		handler: (...args: unknown[]) => unknown,
		options: HookOptions = {},
	): void {
		const declared = modesOf(point);
		if (declared !== undefined && !declared.includes(mode)) {
			throw new TypeError(`${point} is not a ${mode} hook point`);
		}
		// A plugin event (`<ns>:<name>/<event>`) that no hook point declares: observed through the outbox.
		const isEvent =
			mode === "after" &&
			owner !== "core" &&
			point.includes("/") &&
			declared === undefined &&
			!definitions.has(point);
		if (isEvent) {
			const producer = point.slice(0, point.indexOf("/")) as PluginId;
			const observes =
				owner === producer ||
				deps.dependenciesOf(owner as PluginId).includes(producer);
			if (!observes) {
				throw new TypeError(
					`${owner} cannot observe the events of ${producer}: it must be ${producer} or declare it as a dependency`,
				);
			}
		}
		if (options.id !== undefined && !HANDLER_ID.test(options.id)) {
			throw new TypeError(
				`"${options.id}" is not a hook handler id: lowercase letters, digits and hyphens`,
			);
		}
		const id = options.id ?? defaultId(owner, point);
		if (
			registrations.some(
				(r) => r.owner === owner && r.point === point && r.id === id,
			)
		) {
			throw new Error(`Hook ${point} already has the handler ${owner}#${id}`);
		}
		const registration: Registration = {
			owner,
			point,
			mode,
			id,
			priority: options.priority ?? 0,
			seq: (seq += 1),
			handler,
		};
		registrations.push(registration);
		if (mode === "after") {
			const name = handlerName(owner, point, id);
			afterByHandler.set(name, registration);
			deps.afterHandler(
				name,
				isEvent ? point : eventName(point),
				(payload, attempt, eventId) =>
					deliverAfter(name, payload, attempt, eventId),
			);
		}
	}

	/** An `after` handler's delivery: skipped while its plugin is not active, else run and traced. */
	/** Whether an `after` registration receives this payload: a subject-scoped point (`SUBJECT_FIELD`) only for its subject. */
	function receives(registration: Registration, payload: unknown): boolean {
		const subject = SUBJECT_FIELD[registration.point as keyof CoreHookPoints];
		if (subject === undefined || registration.owner === "core") return true;
		const about = (payload as Record<string, unknown>)[subject] as PluginId;
		return (
			about === registration.owner ||
			deps.dependenciesOf(registration.owner as PluginId).includes(about)
		);
	}

	async function deliverAfter(
		name: string,
		payload: unknown,
		attempt: number,
		eventId: string,
	): Promise<void> {
		const registration = afterByHandler.get(name);
		if (!registration || !isActive(registration.owner)) return;
		if (!receives(registration, payload)) return;
		try {
			await guarded(registration, () =>
				registration.handler(
					Object.freeze({ ...(payload as object) }),
					Object.freeze({ id: eventId }),
				),
			);
		} catch (error) {
			const message = describe(error);
			log.warn(
				{
					hook: registration.point,
					owner: registration.owner,
					handler: registration.id,
					attempt,
					error: message,
				},
				"A hook handler failed",
			);
			if (attempt >= deps.retryLimit) {
				const details = {
					point: registration.point,
					owner: registration.owner,
					handler: name,
					error: message,
				};
				await reportDeadLetter(details);
			}
			throw error;
		}
	}

	/** Records a dead letter (the audit log, by default the instance's); a failure there is logged only. */
	async function reportDeadLetter(details: {
		point: PointKey;
		owner: Owner;
		handler: string;
		error: string;
	}): Promise<void> {
		if (!deps.onDeadLetter) {
			log.warn(details, "A hook handler is dead");
			return;
		}
		try {
			await deps.onDeadLetter(details);
		} catch (error) {
			log.error(
				{ ...details, auditError: describe(error) },
				"A dead hook handler could not be recorded",
			);
		}
	}

	async function before(
		point: PointKey,
		payload: Record<string, unknown>,
		context: object,
	): Promise<Record<string, unknown>> {
		let current = payload;
		for (const reg of active(point, "before")) {
			// A plugin has no say in its own disabling.
			if (point === "plugin.disable" && reg.owner === payload.pluginId) {
				continue;
			}
			const snapshot = Object.freeze({ ...current });
			let patch: unknown;
			try {
				patch = await guarded(reg, () => reg.handler(snapshot, context));
			} catch (error) {
				if (error instanceof HookAbort || !OPEN_POINTS.has(point)) throw error;
				log.error(
					{
						hook: point,
						owner: reg.owner,
						handler: reg.id,
						error: describe(error),
					},
					"A before hook failed; it is skipped, so that nobody is locked out",
				);
			}
			if (patch !== undefined && patch !== null) {
				current = { ...current, ...(patch as Record<string, unknown>) };
			}
		}
		return current;
	}

	async function resolve(point: PointKey, payload: unknown): Promise<unknown> {
		for (const reg of active(point, "resolve")) {
			try {
				const value = await guarded(reg, () =>
					reg.handler(Object.freeze({ ...(payload as object) })),
				);
				if (value !== undefined) return value;
			} catch (error) {
				log.error(
					{
						hook: point,
						owner: reg.owner,
						handler: reg.id,
						error: describe(error),
					},
					"A resolve hook failed; it is skipped",
				);
			}
		}
		return undefined;
	}

	/**
	 * Every handler's result that is not `undefined` with the plugin that gave it, in order; a failing handler
	 * is logged and skipped.
	 */
	async function answers(point: PointKey, payload: unknown): Promise<Answer[]> {
		const values: Answer[] = [];
		for (const reg of active(point, "collect")) {
			try {
				const value = await guarded(reg, () =>
					reg.handler(Object.freeze({ ...(payload as object) })),
				);
				if (value !== undefined) values.push({ owner: reg.owner, value });
			} catch (error) {
				log.error(
					{
						hook: point,
						owner: reg.owner,
						handler: reg.id,
						error: describe(error),
					},
					"A collect hook failed; it is skipped",
				);
			}
		}
		return values;
	}

	async function wrap(
		point: PointKey,
		payload: unknown,
		inner: (payload: unknown) => Promise<unknown>,
		context: object,
	): Promise<unknown> {
		const handlers = active(point, "wrap");
		// The caller's own code: it must not gain the level of the handlers around it.
		const own = acting.bind(inner);
		const call = (index: number, current: unknown): Promise<unknown> => {
			const reg = handlers[index];
			if (!reg) return own(current);
			return Promise.resolve().then(() =>
				acting.asSystem(() =>
					reg.handler(
						(next?: unknown) => call(index + 1, next ?? current),
						Object.freeze({ ...(current as object) }),
						context,
					),
				),
			);
		};
		return call(0, payload);
	}

	/** The mode a `run` call uses: the point's declared mode, chosen by the options when it has several. */
	function modeFor(point: PointKey, options: RunOptions): HookMode {
		const declared = modesOf(point);
		const candidates = declared ?? ALL_MODES;
		if (options.tx !== undefined && candidates.includes("after"))
			return "after";
		if (options.inner !== undefined && candidates.includes("wrap"))
			return "wrap";
		// A point without declared modes is a resolve point when some handler resolves it.
		if (
			declared === undefined &&
			registrations.some((r) => r.point === point && r.mode === "resolve")
		) {
			return "resolve";
		}
		const own = candidates.find(
			(mode) => mode === "before" || mode === "resolve" || mode === "collect",
		);
		if (own) return own;
		throw new TypeError(
			`${point} is an ${candidates.join(" or ")} point: pass the transaction of an after point or inner of a wrap point`,
		);
	}

	async function run(
		point: PointKey,
		payload: unknown,
		options: RunOptions = {},
	): Promise<unknown> {
		const schema = definitions.get(point)?.schema;
		const input = schema ? parsePayload(point, schema, payload) : payload;
		const context = {};
		switch (modeFor(point, options)) {
			case "before":
				return before(point, input as Record<string, unknown>, context);
			case "resolve":
				return resolve(point, input);
			case "collect":
				return (await answers(point, input)).map(({ value }) => value);
			case "wrap": {
				// The point's `before` handlers run first and share the context with the wrap chain.
				const patched = (modesOf(point) ?? ALL_MODES).includes("before")
					? await before(point, input as Record<string, unknown>, context)
					: input;
				return wrap(
					point,
					patched,
					options.inner as (p: unknown) => Promise<unknown>,
					context,
				);
			}
			case "after":
				await deps.emit(options.tx as Tx, {
					name: eventName(point),
					payload: input,
				});
				return undefined;
		}
	}

	/**
	 * `permission.check`: whether any handler denies. Every handler runs, in order; a handler that
	 * fails or returns a promise denies (the check is synchronous and fails closed).
	 */
	function denies(point: PointKey, payload: Record<string, unknown>): boolean {
		for (const reg of active(point, "resolve")) {
			const started = performance.now();
			let value: unknown;
			try {
				value = acting.asSystem(() =>
					reg.handler(Object.freeze({ ...payload })),
				);
			} catch (error) {
				trace(reg, "error", started);
				log.error(
					{
						hook: point,
						owner: reg.owner,
						handler: reg.id,
						error: describe(error),
					},
					"A deny-only hook failed; the action is denied",
				);
				return true;
			}
			if (value instanceof Promise) {
				Promise.resolve(value).catch(() => undefined);
				trace(reg, "error", started);
				log.error(
					{ hook: point, owner: reg.owner, handler: reg.id },
					"A deny-only hook returned a promise; the action is denied",
				);
				return true;
			}
			trace(reg, "ok", started);
			if (value === false) return true;
		}
		return false;
	}

	function define(
		owner: Owner,
		name: string,
		schema: v.GenericSchema,
	): HookPointRef<unknown, HookMode, unknown> {
		if (owner === "core")
			throw new TypeError("Only plugins define hook points");
		if (!POINT_NAME.test(name)) {
			throw new TypeError(
				`"${name}" is not a hook point name: lowercase letters, digits, dots and hyphens`,
			);
		}
		const point = `${owner}/${name}`;
		if (definitions.has(point))
			throw new Error(`Hook point ${point} is already defined`);
		definitions.set(point, { schema });
		return Object.freeze({ name: point, schema }) as HookPointRef<
			unknown,
			HookMode,
			unknown
		>;
	}

	/** The `Hooks` a plugin (or core) gets: the SDK's shape, built on this engine. */
	function hooksFor(owner: Owner): Hooks {
		const hooks = {
			before: (
				point: PointArg,
				handler: (payload: unknown) => unknown,
				options?: HookOptions,
			) => add(owner, keyOf(point), "before", handler as never, options),
			after: (
				point: PointArg,
				handler: (payload: unknown) => unknown,
				options?: HookOptions,
			) => add(owner, keyOf(point), "after", handler as never, options),
			wrap: (
				point: PointArg,
				handler: (...args: unknown[]) => unknown,
				options?: HookOptions,
			) => add(owner, keyOf(point), "wrap", handler, options),
			resolve: (
				point: PointArg,
				handler: (payload: unknown) => unknown,
				options?: HookOptions,
			) => add(owner, keyOf(point), "resolve", handler as never, options),
			collect: (
				point: PointArg,
				handler: (payload: unknown) => unknown,
				options?: HookOptions,
			) => add(owner, keyOf(point), "collect", handler as never, options),
			run: (point: PointArg, payload: unknown, options?: RunOptions) =>
				run(keyOf(point), payload, options),
			defineHook: (name: string, schema: v.GenericSchema) =>
				define(owner, name, schema),
		};
		return hooks as unknown as Hooks;
	}

	return {
		/** The hooks of one plugin: what `ctx.hooks` is. */
		hooksFor,
		/** Core's own hooks: the call sites in core register and fire through these. */
		core: hooksFor("core"),
		/** Runs a point (core's, a plugin's, or a handle); the same semantics as `Hooks.run`. */
		run: (point: PointArg, payload: unknown, options?: RunOptions) =>
			run(keyOf(point), payload, options),
		/** Runs a collect point like `run`, and says which plugin gave each answer. */
		answers: (point: PointArg, payload: unknown) =>
			answers(keyOf(point), payload),
		/** Whether a handler of this mode runs for the point now (to skip work no handler needs). */
		has: (point: PointArg, mode: HookMode): boolean =>
			active(keyOf(point), mode).length > 0,
		/** Whether a plugin's setup defined this point (`defineHook`). */
		defined: (point: PointKey): boolean => definitions.has(point),
		/** Whether a `permission.check` handler denies the action. */
		denies,
		/** Forgets a plugin's registrations and definitions (before its setup runs again). */
		removePlugin(owner: PluginId): void {
			for (let i = registrations.length - 1; i >= 0; i -= 1) {
				if (registrations[i]!.owner === owner) registrations.splice(i, 1);
			}
			for (const [name, reg] of afterByHandler) {
				if (reg.owner === owner) afterByHandler.delete(name);
			}
			for (const point of [...definitions.keys()]) {
				if (point.startsWith(`${owner}/`)) definitions.delete(point);
			}
			counters.delete(owner);
		},
	};
}

export type HookEngine<Tx> = ReturnType<typeof createHookEngine<Tx>>;

/** Validates a plugin-defined point's payload; a payload that does not match is a programming error. */
function parsePayload(
	point: PointKey,
	schema: v.GenericSchema,
	payload: unknown,
): unknown {
	const result = v.safeParse(schema, payload);
	if (!result.success) {
		throw new TypeError(
			`The payload of ${point} does not match its schema: ${result.issues.map((issue) => issue.message).join("; ")}`,
		);
	}
	return result.output;
}
