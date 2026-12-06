/*
 * The built-in plugins, in the order their first enablement follows (SPEC §8.2). Each entry is a
 * plugin folder, relative to the repository root, or an npm package name. Third-party plugins
 * are added through `plugins.local.ts` or the image builder; they are not listed here.
 */
export const plugins: readonly string[] = [];
