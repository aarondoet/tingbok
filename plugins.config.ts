/*
 * The built-in plugins, in the order their first enablement follows. Each entry is a
 * plugin folder, relative to the repository root, or an npm package name. Third-party plugins
 * are added through `plugins.local.ts` or the image builder; they are not listed here.
 */
export const plugins: readonly string[] = [
	"src/plugins/builtin/people",
	"src/plugins/builtin/attendance",
	"src/plugins/builtin/printer",
	"src/plugins/builtin/mail",
	"src/plugins/builtin/calendar",
	"src/plugins/builtin/meetings",
	"src/plugins/builtin/todos",
	"src/plugins/builtin/motions",
	"src/plugins/builtin/search",
	"src/plugins/builtin/retention",
];
