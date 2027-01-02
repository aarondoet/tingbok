/*
 * The browser runtime of the enabled plugins: each plugin's client entry runs once, in dependency
 * order, and its registrations (slots, overrides, pages, navigation, renderers, editor extensions)
 * and exports are kept here. Built from the enabled plugins only, so a disabled plugin contributes
 * nothing. The runtime is a plain value: the host builds one per request (on the server) or per
 * page (in the browser), so no state is shared between requests or instances.
 */
import { untrack } from "svelte";
import {
	type ClientContext,
	type ClientEntry,
	type EditorExtension,
	type ExportsOf,
	type FieldWidgetProps,
	type I18nKey,
	isPluginId,
	type PluginAccess,
	type PluginClientExports,
	type PluginId,
	type PluginManifest,
	parsePluginId,
	type ReplaceableComponent,
	satisfiesRange,
	type SlotCondition,
	type UiExtensions,
	type VersionOption,
} from "@tingbok/plugin-sdk";
import type {
	AnyComponent,
	ClientAccess,
	LiveSource,
	OverrideLayer,
	SlotEntry,
} from "@tingbok/plugin-sdk/client";
import type { Component } from "svelte";
import { Availability } from "./availability.svelte.ts";
import {
	literalCount,
	matchSegments,
	parseRoutePath,
	type Segment,
	sameShape,
} from "./routes.ts";

/** What the runtime reads of a plugin's manifest. */
export type PluginSummary = Pick<PluginManifest, "version" | "dependencies"> & {
	slots?: readonly { name: string }[];
	components?: readonly { name: string }[];
};

/** An enabled plugin as the runtime needs it: in dependency order, with its client entry if it has one. */
export interface LoadedClientPlugin {
	id: PluginId;
	version: string;
	manifest: PluginSummary;
	entry?: ClientEntry<unknown>;
}

export interface NavEntry {
	plugin: PluginId;
	order: number;
	label: I18nKey;
	href: string;
	icon?: string;
	when?: SlotCondition;
}

/** What a plugin shows the blocks of a type with. */
export interface BlockRenderer {
	plugin: PluginId;
	component: AnyComponent;
}

export interface EditorExtensionEntry {
	plugin: PluginId;
	extension: EditorExtension;
}

/** The control of a field in the visual editor's forms. */
export interface FieldWidgetEntry {
	plugin: PluginId;
	component: Component<FieldWidgetProps>;
}

export interface PluginMatch {
	plugin: PluginId;
	page: AnyComponent;
	params: Record<string, string>;
	/** Mounted under `/p/x/…` as well: reachable without signing in. */
	public: boolean;
	title?: I18nKey;
}

/** A plugin whose client entry failed; it contributes nothing. */
export interface PluginFailure {
	plugin: PluginId;
	reason: string;
}

interface RouteEntry {
	plugin: PluginId;
	segments: Segment[];
	page: AnyComponent;
	public: boolean;
	title?: I18nKey;
}

/** A registration staged while a plugin's entry runs; committed only when the entry succeeds. */
type Registration =
	| {
			kind: "slot";
			name: string;
			component: AnyComponent;
			order: number;
			when?: SlotCondition;
	  }
	| {
			kind: "nav";
			label: I18nKey;
			href: string;
			icon?: string;
			order: number;
			when?: SlotCondition;
	  }
	| { kind: "override"; key: ReplaceableComponent; component: AnyComponent }
	| {
			kind: "route";
			path: string;
			segments: Segment[];
			page: AnyComponent;
			public: boolean;
			title?: I18nKey;
	  }
	| {
			kind: "renderer";
			lang: string;
			component: AnyComponent;
			view?: AnyComponent;
	  }
	| { kind: "editor"; extension: EditorExtension }
	| {
			kind: "field";
			lang: string;
			field: string;
			component: Component<FieldWidgetProps>;
	  };

const byOrder = (a: { order: number }, b: { order: number }) =>
	a.order - b.order;

function addTo<T>(map: Map<string, T[]>, key: string, value: T): void {
	map.set(key, [...(map.get(key) ?? []), value]);
}

const reasonOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

/** Runs one plugin action on the server (the host's `callPluginAction`). */
export type ActionCaller = (
	plugin: PluginId,
	name: string,
	input: unknown,
) => Promise<unknown>;

/** What the runtime tells the developer of a plugin, once for each case. */
export interface RuntimeReports {
	/** A component of `consumer` reads `plugin`, which it does not declare as a dependency. */
	undeclaredRead?(consumer: PluginId, plugin: PluginId): void;
	/** Somebody uses the slot or component `name` of `owner`, whose manifest does not declare it. */
	undeclaredName?(
		owner: PluginId,
		kind: "slot" | "component",
		name: string,
	): void;
}

/** The plugin and the local name in `<ns>:<name>/<local>`; `undefined` for a name of the app. */
function ownedName(
	name: string,
): { owner: PluginId; local: string } | undefined {
	const slash = name.indexOf("/");
	const owner = name.slice(0, slash);
	return slash > 0 && isPluginId(owner)
		? { owner, local: name.slice(slash + 1) }
		: undefined;
}

export class ClientRuntime implements ClientAccess {
	readonly #manifests = new Map<PluginId, PluginSummary>();
	readonly #reports: RuntimeReports;
	readonly #reported = new Set<string>();
	readonly #versions = new Map<PluginId, string>();
	readonly #exports = new Map<PluginId, unknown>();
	readonly #slots = new Map<string, SlotEntry[]>();
	readonly #overrides = new Map<string, OverrideLayer[]>();
	readonly #nav: NavEntry[] = [];
	readonly #routes: RouteEntry[] = [];
	readonly #renderers = new Map<string, BlockRenderer[]>();
	readonly #views = new Map<string, BlockRenderer[]>();
	readonly #editors: EditorExtensionEntry[] = [];
	/** By `lang` and field. */
	readonly #fields = new Map<string, Map<string, FieldWidgetEntry>>();
	readonly #failures: PluginFailure[] = [];

	readonly #call: ActionCaller | undefined;

	readonly #availability: Availability;

	constructor(
		plugins: readonly LoadedClientPlugin[],
		call?: ActionCaller,
		availability: Availability = new Availability(),
		reports: RuntimeReports = {},
		readonly live?: LiveSource,
	) {
		// The caller counts its open calls in reactive state: an effect that calls an action would run again and again.
		this.#call = call && ((...args) => untrack(() => call(...args)));
		this.#availability = availability;
		this.#reports = reports;
		for (const plugin of plugins) this.#enable(plugin);
		// Only now is every plugin known: one may add to a plugin that starts after it.
		for (const name of this.#slots.keys()) this.#checkName("slot", name);
		for (const key of this.#overrides.keys()) this.#checkName("component", key);
	}

	/** Runs an action of a plugin on the server; absent where the runtime was built without a caller. */
	get callAction(): ActionCaller | undefined {
		return this.#call;
	}

	/** The plugins whose client entries failed, with the reason. */
	get failures(): readonly PluginFailure[] {
		return this.#failures;
	}

	/** The slot's entries in order (`when` is evaluated by the caller, where it is reactive). */
	/** The names of the custom settings widgets the enabled plugins provide. */
	settingWidgets(): string[] {
		const prefix = "settings.widget:";
		return [...this.#slots.keys()]
			.filter((name) => name.startsWith(prefix))
			.map((name) => name.slice(prefix.length));
	}

	slots(name: string): readonly SlotEntry[] {
		this.#checkName("slot", name);
		return this.#fitting(name, this.#slots.get(name));
	}

	/** The overrides of a replaceable component, in plugin order: the last one is the outermost. */
	overrides(key: string): readonly OverrideLayer[] {
		this.#checkName("component", key);
		return this.#fitting(key, this.#overrides.get(key));
	}

	/**
	 * What plugins added to a name. For a name of a plugin, only those whose declared range fits the version of
	 * that plugin, as for its exports: the others were written for other props.
	 */
	#fitting<Entry extends { plugin: PluginId }>(
		name: string,
		entries: readonly Entry[] = [],
	): readonly Entry[] {
		const owned = ownedName(name);
		return owned === undefined
			? entries
			: entries.filter(({ plugin }) =>
					this.#accepts(plugin, owned.owner, undefined),
				);
	}

	/** Reports a name of an enabled plugin that its manifest does not declare. */
	#checkName(kind: "slot" | "component", name: string): void {
		const owned = ownedName(name);
		const manifest = owned && this.#manifests.get(owned.owner);
		if (!manifest) return;
		const declared = kind === "slot" ? manifest.slots : manifest.components;
		if (declared?.some((entry) => entry.name === owned.local)) return;
		this.#once(`${kind}\n${name}`, () =>
			this.#reports.undeclaredName?.(owned.owner, kind, owned.local),
		);
	}

	/** Runs a report once: a component renders again and asks the same each time. */
	#once(key: string, report: () => void): void {
		if (this.#reported.has(key)) return;
		this.#reported.add(key);
		report();
	}

	/** The navigation entries in order (`when` is evaluated by the caller). */
	navigation(): readonly NavEntry[] {
		return this.#nav;
	}

	/** What shows a block type in the editors' preview: the last registered wins. */
	renderer(lang: string): BlockRenderer | undefined {
		return this.#renderers.get(lang)?.at(-1);
	}

	/** What shows a block type where a protocol is read: the last registered view wins. */
	view(lang: string): BlockRenderer | undefined {
		return this.#views.get(lang)?.at(-1);
	}

	editorExtensions(): readonly EditorExtensionEntry[] {
		return this.#editors;
	}

	/** The control of a field of a block type: the last registered wins. */
	fieldWidget(lang: string, field: string): FieldWidgetEntry | undefined {
		return this.#fields.get(lang)?.get(field);
	}

	/**
	 * The page for a path below `/x/` (`[namespace, name, ...path]`), or `undefined`. The most
	 * literal match wins. Public pages are reached under `/p/x/` as well; the caller decides.
	 */
	match(segments: readonly string[]): PluginMatch | undefined {
		let best:
			| { route: RouteEntry; params: Record<string, string>; literals: number }
			| undefined;
		for (const route of this.#routes) {
			const params = matchSegments(route.segments, segments);
			if (!params) continue;
			const literals = literalCount(route.segments);
			if (!best || literals > best.literals) best = { route, params, literals };
		}
		if (!best) return undefined;
		const { route, params } = best;
		return {
			plugin: route.plugin,
			page: route.page,
			params,
			public: route.public,
			title: route.title,
		};
	}

	/** Version-aware access for a component of `consumer` (`undefined` for a host component). */
	access(consumer: PluginId | undefined): PluginAccess<PluginClientExports> {
		return {
			get: <Id extends PluginId>(
				id: Id,
				options?: { version?: VersionOption },
			): ExportsOf<PluginClientExports, Id> | undefined => {
				if (
					consumer !== undefined &&
					id !== consumer &&
					this.#declared(consumer, id) === undefined
				) {
					this.#once(`read\n${consumer}\n${id}`, () =>
						this.#reports.undeclaredRead?.(consumer, id),
					);
				}
				return this.#accepts(consumer, id, options?.version)
					? (this.#exports.get(id) as
							ExportsOf<PluginClientExports, Id> | undefined)
					: undefined;
			},
			version: (id) => this.#versions.get(id),
			satisfies: (id, range) => {
				const version = this.#versions.get(id);
				return version !== undefined && satisfiesRange(version, range);
			},
		};
	}

	#accepts(
		consumer: PluginId | undefined,
		id: PluginId,
		explicit: VersionOption | undefined,
	): boolean {
		const version = this.#versions.get(id);
		if (version === undefined) return false;
		// `null` and `true` are explicit "any version", so the declared range applies only when omitted.
		const range =
			explicit !== undefined ? explicit : this.#declared(consumer, id);
		return (
			range === undefined ||
			range === true ||
			range === null ||
			range === "*" ||
			satisfiesRange(version, range)
		);
	}

	#declared(consumer: PluginId | undefined, id: PluginId): string | undefined {
		if (!consumer) return undefined;
		const dependencies = this.#manifests.get(consumer)?.dependencies;
		return (
			dependencies?.required?.[id] ??
			dependencies?.optional?.[id] ??
			dependencies?.recommended?.[id]
		);
	}

	#enable(plugin: LoadedClientPlugin): void {
		const staged: Registration[] = [];
		const ctx: ClientContext = {
			id: plugin.id,
			version: plugin.version,
			ui: this.#ui(plugin.id, staged),
			plugins: this.access(plugin.id),
			availability: (name) => () =>
				this.#availability.has(`${plugin.id}/${name}`),
		};
		let exported: unknown;
		try {
			exported = plugin.entry?.setup(ctx);
		} catch (error) {
			this.#failures.push({ plugin: plugin.id, reason: reasonOf(error) });
			return;
		}
		if (exported instanceof Promise) {
			this.#failures.push({
				plugin: plugin.id,
				reason: "A client entry must register synchronously",
			});
			return;
		}
		const clash = this.#routeClash(staged);
		if (clash) {
			this.#failures.push({ plugin: plugin.id, reason: clash });
			return;
		}
		this.#commit(plugin, staged, exported);
	}

	/** The first page path of `staged` that another page already claims, as a message. */
	#routeClash(staged: readonly Registration[]): string | undefined {
		const claimed = this.#routes.map((route) => route.segments);
		for (const registration of staged) {
			if (registration.kind !== "route") continue;
			if (
				claimed.some((segments) => sameShape(segments, registration.segments))
			) {
				return `The page path "${registration.path}" is already claimed`;
			}
			claimed.push(registration.segments);
		}
		return undefined;
	}

	#commit(
		plugin: LoadedClientPlugin,
		staged: readonly Registration[],
		exported: unknown,
	): void {
		for (const registration of staged) {
			switch (registration.kind) {
				case "slot":
					addTo(this.#slots, registration.name, {
						plugin: plugin.id,
						order: registration.order,
						component: registration.component,
						when: registration.when,
					});
					this.#slots.get(registration.name)!.sort(byOrder);
					break;
				case "nav":
					this.#nav.push({
						plugin: plugin.id,
						order: registration.order,
						label: registration.label,
						href: registration.href,
						icon: registration.icon,
						when: registration.when,
					});
					this.#nav.sort(byOrder);
					break;
				case "override":
					addTo(this.#overrides, registration.key, {
						plugin: plugin.id,
						component: registration.component,
					});
					break;
				case "route":
					this.#routes.push({
						plugin: plugin.id,
						segments: registration.segments,
						page: registration.page,
						public: registration.public,
						title: registration.title,
					});
					break;
				case "renderer":
					addTo(this.#renderers, registration.lang, {
						plugin: plugin.id,
						component: registration.component,
					});
					if (registration.view) {
						addTo(this.#views, registration.lang, {
							plugin: plugin.id,
							component: registration.view,
						});
					}
					break;
				case "editor":
					this.#editors.push({
						plugin: plugin.id,
						extension: registration.extension,
					});
					break;
				case "field": {
					const { lang, field, component } = registration;
					const fields = this.#fields.get(lang) ?? new Map();
					fields.set(field, { plugin: plugin.id, component });
					this.#fields.set(lang, fields);
					break;
				}
			}
		}
		this.#manifests.set(plugin.id, plugin.manifest);
		this.#versions.set(plugin.id, plugin.version);
		if (exported !== undefined) this.#exports.set(plugin.id, exported);
	}

	#ui(id: PluginId, staged: Registration[]): UiExtensions {
		const { namespace, name } = parsePluginId(id);
		return {
			slot: (name, component, options) => {
				staged.push({
					kind: "slot",
					name,
					component,
					order: options?.order ?? 0,
					when: options?.when,
				});
			},
			override: (key, component) => {
				staged.push({ kind: "override", key, component });
			},
			route: (path, page, options) => {
				staged.push({
					kind: "route",
					path,
					segments: [
						{ literal: namespace },
						{ literal: name },
						...parseRoutePath(path),
					],
					page,
					public: options?.public === true,
					title: options?.title,
				});
			},
			navItem: (item) => {
				staged.push({
					kind: "nav",
					label: item.label,
					href: item.href,
					icon: item.icon,
					order: item.order ?? 0,
					when: item.when,
				});
			},
			settingsPanel: (scope, component) => {
				staged.push({
					kind: "slot",
					name: scope === "admin" ? "settings.admin" : "settings.user",
					component,
					order: 0,
				});
			},
			dashboardWidget: (component, options) => {
				staged.push({
					kind: "slot",
					name: "dashboard.widget",
					component,
					order: options?.order ?? 0,
					when: options?.when,
				});
			},
			settingWidget: (name, component) => {
				staged.push({
					kind: "slot",
					name: `settings.widget:${name}`,
					component,
					order: 0,
				});
			},
			editor: {
				extension: (extension) => {
					staged.push({ kind: "editor", extension });
				},
				fieldWidget: (lang, field, component) => {
					staged.push({ kind: "field", lang, field, component });
				},
			},
			render: (lang, component, options) => {
				staged.push({
					kind: "renderer",
					lang,
					component,
					view: options?.view,
				});
			},
		};
	}
}
