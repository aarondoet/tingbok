/*
 * The plugin runtime's pure parts, shared by the app and the testkit (`@tingbok/plugin-sdk/runtime`):
 * the permission registry, the plugin resolution and its registry. They import nothing from the host,
 * so the same code decides what runs in the app and in `createTestHost`.
 */
export * from "./permissions.ts";
export * from "./registry.ts";
export * from "./activation.ts";
export * from "./server-setup.ts";
