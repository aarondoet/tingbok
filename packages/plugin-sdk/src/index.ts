/**
 * The Tingbok plugin SDK: the types and helpers a plugin is written against.
 *
 * ```ts
 * // manifest.ts
 * export default definePlugin({ id: "myorg:budget", version: "1.0.0", apiVersion: "^1.0.0", … });
 * // server.ts
 * export default defineServer({ manifest, actions: {}, setup: (ctx) => { ctx.hooks.after("protocol.publish", …); } });
 * // client.ts
 * export default defineClient((ctx) => { ctx.ui.navItem(…); });
 * ```
 */
export type * from "./editor/types.ts";
export type * from "./plugin/context.ts";
export { type ClientEntry, defineClient } from "./plugin/define-client.ts";
export { defineServer, definePlugin, type PageLoads } from "./plugin/define.ts";
export type {
	NoActions,
	PluginEnvDeclaration,
	ServerEntry,
} from "./plugin/define.ts";
export type * from "./plugin/datasets.ts";
export type * from "./plugin/views.ts";
export type * from "./plugin/live.ts";
export type * from "./plugin/protocol-writes.ts";
export type * from "./plugin/attachments.ts";
export type * from "./plugin/rules.ts";
export {
	PROTOCOL_ACCESS_RIGHTS,
	ProtocolDraftError,
} from "./plugin/protocol-writes.ts";
export { DATASET_OWNER_KINDS, DATASET_PAGE_LIMIT } from "./plugin/datasets.ts";
export { summarySection, summaryText } from "./plugin/summary.ts";
export type { SummaryField } from "./plugin/summary.ts";
export { forActor, requireSystem } from "./plugin/acting.ts";
export { perLanguage } from "./plugin/per-language.ts";
export {
	rulePreview,
	type RulePreviewAnswer,
	type RulePreviewInput,
} from "./plugin/rule-preview.ts";
export {
	AccessDenied,
	ActionAbort,
	ManifestValidationError,
} from "./plugin/errors.ts";
export type { ManifestErrorCode, ManifestIssue } from "./plugin/errors.ts";
export type * from "./plugin/exports.ts";
export { exportsFor } from "./plugin/exports.ts";
export {
	createProviders,
	type Provided,
	type Providers,
} from "./plugin/providers.ts";
export type * from "./plugin/actions-client.ts";
export { createActionsClient } from "./plugin/actions-client.ts";
export { HookAbort } from "./plugin/hooks.ts";
export type * from "./plugin/hooks.ts";
export {
	BUILTIN_NAMESPACE,
	PLUGIN_ID_PATTERN,
	isPluginId,
	parsePluginId,
} from "./plugin/id.ts";
export type { PluginId } from "./plugin/id.ts";
export {
	manifestIssues,
	syntaxContributions,
	validateManifest,
} from "./plugin/manifest.ts";
export type {
	PluginDependencies,
	PluginManifest,
	RuleActionDef,
	RuleTriggerDef,
} from "./plugin/manifest.ts";
export { LEVELS, ruleFitsScope } from "./plugin/permissions.ts";
export {
	isOutboundAllowList,
	outboundAllowList,
} from "./outbound/allow-list.ts";
export {
	NO_OUTBOUND_POLICY,
	OutboundPolicyError,
	grantFor,
	parseOutboundPolicy,
	readOutboundPolicy,
} from "./outbound/policy.ts";
export type { Grant, HostEntry, OutboundPolicy } from "./outbound/policy.ts";
export type * from "./plugin/permissions.ts";
export {
	bumpVersion,
	compareVersions,
	isValidRange,
	isValidVersion,
	satisfiesRange,
} from "./plugin/version.ts";
export type * from "./syntax/types.ts";
export { referenceLink } from "./syntax/nodes.ts";
export {
	type Attendee,
	attendanceOf,
	attendeesOf,
	matchPerson,
	type MotionCategoryLint,
	type MotionLintData,
	type MotionPersonLint,
} from "./syntax/motions.ts";
export type { Auth } from "./auth/index.ts";
export type { Logger, LogFields, LogFn } from "./log/index.ts";
export type { I18nKey, Msg } from "./i18n/types.ts";
