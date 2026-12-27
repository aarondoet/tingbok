/*
 * The plugin admin's texts: the reasons, warnings, suggestions and dependency states of the
 * catalogue, as sentences in the request's language. Each state has its message; nothing is
 * assembled from fragments.
 */
import { m } from "#lib/i18n/generated/messages.js";
import {
	type DatasetAccess,
	type PluginId,
	PROTOCOL_ACCESS_RIGHTS,
	type ProtocolAccessRight,
} from "@tingbok/plugin-sdk";
import type { DependencyView, PluginView } from "./catalogue.ts";
import type {
	BlockReason,
	PluginHint,
	PluginWarning,
} from "@tingbok/plugin-sdk/runtime";

/** Why a plugin cannot run. */
export function reasonText(reason: BlockReason): string {
	switch (reason.code) {
		case "missing-dependency":
			return m.admin_plugins_reason_missing({
				dependency: reason.dependency,
				range: reason.range,
			});
		case "version-mismatch":
			return m.admin_plugins_reason_version({
				dependency: reason.dependency,
				range: reason.range,
				found: reason.found,
			});
		case "dependency-unavailable":
			return reason.because === "disabled"
				? m.admin_plugins_reason_disabled({ dependency: reason.dependency })
				: m.admin_plugins_reason_blocked({ dependency: reason.dependency });
		case "cycle":
			return m.admin_plugins_reason_cycle({ cycle: reason.cycle.join(", ") });
		case "conflict":
			return m.admin_plugins_reason_conflict({
				other: reason.with,
				kind: reason.kind,
				claim: reason.claim,
			});
		case "permissions":
			return m.admin_plugins_reason_permissions();
	}
}

/** A warning about a plugin that runs. */
export function warningText(warning: PluginWarning): string {
	switch (warning.code) {
		case "optional-version-mismatch":
			return m.admin_plugins_warning_optional({
				dependency: warning.dependency,
				found: warning.found,
				range: warning.range,
			});
		case "unknown-implication-source":
			return m.admin_plugins_warning_implication({
				target: warning.target,
				source: warning.source,
			});
	}
}

/** A suggestion for a plugin that runs. */
export function hintText(hint: PluginHint): string {
	switch (hint.code) {
		case "recommended-not-enabled":
			return m.admin_plugins_hint_enable({ dependency: hint.dependency });
		case "recommended-not-installed":
			return m.admin_plugins_hint_install({
				dependency: hint.dependency,
				range: hint.range,
			});
		case "needs-update":
			return m.admin_plugins_hint_update({
				dependency: hint.dependency,
				range: hint.range,
				found: hint.found,
			});
	}
}

/** A declared dependency: what the plugin declares, and the state of that plugin on this instance. */
export function dependencyText(dependency: DependencyView): {
	relation: string;
	state: string;
} {
	const declared = {
		dependency: dependency.dependency,
		range: dependency.range,
	};
	const relation =
		dependency.kind === "required"
			? m.admin_plugins_dependency_required(declared)
			: dependency.kind === "optional"
				? m.admin_plugins_dependency_optional(declared)
				: m.admin_plugins_dependency_recommended(declared);
	const state = dependency.running
		? m.admin_plugins_dependency_running({ dependency: dependency.dependency })
		: dependency.found === undefined
			? m.admin_plugins_dependency_missing({
					dependency: dependency.dependency,
				})
			: dependency.satisfied
				? m.admin_plugins_dependency_stopped({
						dependency: dependency.dependency,
					})
				: m.admin_plugins_dependency_mismatch({
						dependency: dependency.dependency,
						found: dependency.found,
					});
	return { relation, state };
}

/** A plugin of the catalogue as the admin page shows it: its facts, and every text as a sentence. */
export function adminView(plugin: PluginView): AdminPluginView {
	return {
		id: plugin.id,
		title: plugin.title,
		description: plugin.description,
		version: plugin.version,
		installedVersion: plugin.installedVersion,
		enabled: plugin.enabled,
		running: plugin.running,
		status: plugin.status,
		reasons: plugin.reasons.map(reasonText),
		warnings: plugin.warnings.map(warningText),
		hints: plugin.hints.map(hintText),
		dependencies: plugin.dependencies.map(dependencyText),
		dependents: plugin.dependents,
		degradedDependents: plugin.degradedDependents,
		datasetAccess:
			plugin.datasetAccess && datasetAccessText(plugin.datasetAccess),
		protocolAccess: protocolAccessTexts(plugin.protocolAccess),
		hasData: plugin.hasData,
	};
}

/** What a plugin may do with the instance's datasets (ADR 0074). */
export function datasetAccessText(access: DatasetAccess): string {
	return access === "purge"
		? m.admin_plugins_datasets_purge()
		: m.admin_plugins_datasets_read();
}

const PROTOCOL_ACCESS_TEXTS: Record<ProtocolAccessRight, () => string> = {
	edit: m.admin_plugins_protocols_edit,
	create: m.admin_plugins_protocols_create,
	lifecycle: m.admin_plugins_protocols_lifecycle,
	attachments: m.admin_plugins_protocols_attachments,
};

/** What a plugin changes about protocols by itself, a sentence for each kind of change. */
export function protocolAccessTexts(
	access: readonly ProtocolAccessRight[],
): string[] {
	return PROTOCOL_ACCESS_RIGHTS.filter((right) => access.includes(right)).map(
		(right) => PROTOCOL_ACCESS_TEXTS[right](),
	);
}

/** What the admin page renders for one plugin. */
export type AdminPluginView = {
	id: PluginId;
	title: string;
	description: string;
	version: string;
	installedVersion: string | undefined;
	enabled: boolean;
	running: boolean;
	status: PluginView["status"];
	reasons: string[];
	warnings: string[];
	hints: string[];
	dependencies: { relation: string; state: string }[];
	dependents: PluginId[];
	degradedDependents: PluginId[];
	/** What it may do with the instance's datasets; undefined when its manifest declares no access. */
	datasetAccess: string | undefined;
	/** What it changes about protocols by itself; empty when its manifest declares nothing. */
	protocolAccess: string[];
	hasData: boolean;
};
