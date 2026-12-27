/*
 * The admin's view of the installed plugins: status, the reasons a plugin
 * cannot run, its warnings and suggestions, its dependencies and dependants. Pure: it takes the
 * resolution and the stored enablement, and returns plain data the admin screen renders with messages.
 */
import type {
	DatasetAccess,
	PluginId,
	ProtocolAccessRight,
} from "@tingbok/plugin-sdk";
import { satisfiesRange } from "@tingbok/plugin-sdk";
import type { PluginRow } from "@tingbok/plugin-sdk/runtime";
import type {
	BlockReason,
	DependencyKind,
	InstalledPlugin,
	PluginHint,
	PluginWarning,
	Resolution,
} from "@tingbok/plugin-sdk/runtime";

/** One declared dependency of a plugin, with what the instance found for it. */
export type DependencyView = {
	kind: DependencyKind;
	dependency: PluginId;
	/** The declared range. */
	range: string;
	/** The installed version of the dependency, if it is bundled. */
	found?: string;
	/** Whether the installed version satisfies the range. */
	satisfied: boolean;
	/** Whether the dependency runs now. */
	running: boolean;
};

export type PluginView = {
	id: PluginId;
	title: string;
	description: string;
	/** The bundled version. */
	version: string;
	/** The version that was enabled last, if it was ever enabled. */
	installedVersion?: string;
	/** Whether the admin has enabled it (the stored flag, not whether it runs). */
	enabled: boolean;
	/** Whether it runs on this instance. */
	running: boolean;
	status: "running" | "disabled" | "blocked";
	reasons: BlockReason[];
	warnings: PluginWarning[];
	hints: PluginHint[];
	dependencies: DependencyView[];
	/** Installed plugins that declare this one as a required or optional dependency. */
	dependents: PluginId[];
	/** Running plugins that use this one as an optional dependency: they keep running but degrade. */
	degradedDependents: PluginId[];
	/** What the plugin may do with the instance's datasets, when its manifest declares it (ADR 0074). */
	datasetAccess?: DatasetAccess;
	/** What it changes about protocols by itself (`protocolAccess` in its manifest). */
	protocolAccess: readonly ProtocolAccessRight[];
	hasMigrations: boolean;
	/** Whether its database schema exists: it has data that can be removed. */
	hasData: boolean;
};

export type CatalogueInput = {
	plugins: readonly (InstalledPlugin & {
		title: string;
		description: string;
		hasMigrations: boolean;
		hasData: boolean;
	})[];
	rows: readonly PluginRow[];
	resolution: Resolution;
};

/** The admin's view of every bundled plugin, by id. */
export function catalogue({
	plugins,
	rows,
	resolution,
}: CatalogueInput): PluginView[] {
	const stored = new Map(rows.map((row) => [row.pluginId, row]));
	const byId = new Map(plugins.map((plugin) => [plugin.manifest.id, plugin]));
	const running = new Set(resolution.order);
	const dependentsOf = new Map<PluginId, PluginId[]>();
	const optionalDependentsOf = new Map<PluginId, PluginId[]>();
	for (const plugin of plugins) {
		for (const kind of ["required", "optional"] as const) {
			for (const dependency of Object.keys(
				plugin.manifest.dependencies?.[kind] ?? {},
			)) {
				const list = dependentsOf.get(dependency as PluginId) ?? [];
				list.push(plugin.manifest.id);
				dependentsOf.set(dependency as PluginId, list);
				if (kind === "optional") {
					const optional =
						optionalDependentsOf.get(dependency as PluginId) ?? [];
					optional.push(plugin.manifest.id);
					optionalDependentsOf.set(dependency as PluginId, optional);
				}
			}
		}
	}
	return plugins.map((plugin): PluginView => {
		const id = plugin.manifest.id;
		const state = resolution.states.get(id);
		const row = stored.get(id);
		const dependencies = (
			["required", "optional", "recommended"] as const
		).flatMap((kind) =>
			Object.entries(plugin.manifest.dependencies?.[kind] ?? {}).map(
				([dependency, range]): DependencyView => {
					const found = byId.get(dependency as PluginId)?.manifest.version;
					return {
						kind,
						dependency: dependency as PluginId,
						range,
						found,
						satisfied: found !== undefined && satisfiesRange(found, range),
						running: running.has(dependency as PluginId),
					};
				},
			),
		);
		const status: PluginView["status"] =
			state?.status === "enabled"
				? "running"
				: state?.status === "blocked"
					? "blocked"
					: "disabled";
		return {
			id,
			title: plugin.title,
			description: plugin.description,
			version: plugin.manifest.version,
			installedVersion: row?.installedVersion,
			enabled: row?.enabled ?? false,
			running: running.has(id),
			status,
			reasons: state?.status === "blocked" ? state.reasons : [],
			warnings: state?.status === "enabled" ? state.warnings : [],
			hints: state?.status === "enabled" ? state.hints : [],
			dependencies,
			dependents: dependentsOf.get(id) ?? [],
			degradedDependents: (optionalDependentsOf.get(id) ?? []).filter(
				(dependent) => running.has(dependent),
			),
			datasetAccess: plugin.manifest.datasetAccess,
			protocolAccess: plugin.manifest.protocolAccess ?? [],
			hasMigrations: plugin.hasMigrations,
			hasData: plugin.hasData,
		};
	});
}
