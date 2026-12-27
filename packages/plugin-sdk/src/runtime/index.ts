/*
 * The plugin runtime's pure parts, shared by the app and the testkit (`@tingbok/plugin-sdk/runtime`):
 * the permission registry, the plugin resolution and its registry. They import nothing from the host,
 * so the same code decides what runs in the app and in `createTestHost`.
 */
export * from "./permissions.ts";
export * from "./registry.ts";
export * from "./activation.ts";
export * from "./server-setup.ts";
export {
	CORE_MODES,
	createHookEngine,
	dependenciesFrom,
	pointModesFrom,
	eventName,
	HOOK_TIMEOUT_MS,
	HookTimeoutError,
} from "./hooks.ts";
export type {
	HookEngine,
	HookEngineDeps,
	Owner as HookOwner,
	PointKey,
} from "./hooks.ts";
export * from "./settings-schema.ts";
export { REDACTED } from "./redaction.ts";
export * from "./server-context.ts";
export * from "./jobs.ts";
export * from "./protocol-access.ts";
export * from "./live.ts";
export * from "./rules.ts";
export * from "./protocol-draft.ts";
export * from "./outbox.ts";
