/*
 * The plugin configurations of the plugin matrix (P8-10). Each one is the exact set of built-in plugins
 * that is enabled while its smoke journey runs; the matrix checks that the instances report that set.
 * A configuration includes the plugins it requires (attendance requires people). The tooling test
 * `tests/tooling/plugin-matrix.test.ts` keeps every built-in in at least one configuration.
 */

export type Configuration = {
	/** The test's title. */
	name: string;
	/** The enabled built-in plugins, by id. */
	plugins: readonly string[];
};

export const CONFIGURATIONS: readonly Configuration[] = [
	{ name: "all built-ins on", plugins: allBuiltIns() },
	{ name: "only core, no built-in plugin", plugins: [] },
	{ name: "people alone", plugins: ["builtin:people"] },
	{
		name: "attendance with its required people",
		plugins: ["builtin:people", "builtin:attendance"],
	},
	{ name: "printer alone", plugins: ["builtin:printer"] },
	{ name: "mail alone", plugins: ["builtin:mail"] },
	{ name: "calendar alone", plugins: ["builtin:calendar"] },
	{ name: "meetings without calendar", plugins: ["builtin:meetings"] },
	{
		name: "meetings with calendar",
		plugins: ["builtin:calendar", "builtin:meetings"],
	},
	{ name: "todos alone", plugins: ["builtin:todos"] },
	{
		name: "todos with calendar",
		plugins: ["builtin:calendar", "builtin:todos"],
	},
	{
		name: "todos with people",
		plugins: ["builtin:people", "builtin:todos"],
	},
	{ name: "motions alone", plugins: ["builtin:motions"] },
	{ name: "retention alone", plugins: ["builtin:retention"] },
	{
		name: "retention with people",
		plugins: ["builtin:people", "builtin:retention"],
	},
	{ name: "search alone", plugins: ["builtin:search"] },
	{
		name: "people with search",
		plugins: ["builtin:people", "builtin:search"],
	},
	{
		name: "todos with search",
		plugins: ["builtin:search", "builtin:todos"],
	},
	{
		name: "motions with search",
		plugins: ["builtin:motions", "builtin:search"],
	},
];

function allBuiltIns(): readonly string[] {
	return [
		"builtin:people",
		"builtin:attendance",
		"builtin:printer",
		"builtin:mail",
		"builtin:calendar",
		"builtin:meetings",
		"builtin:todos",
		"builtin:motions",
		"builtin:search",
		"builtin:retention",
	];
}

/**
 * The pages each built-in serves, and what the signed-in administrator sees of it: `paths` answer 200
 * while the plugin is enabled and 404 while it is not, and `nav` is the navigation link it adds.
 */
export type Surface = {
	plugin: string;
	paths: readonly string[];
	nav?: readonly string[];
};

export const SURFACES: readonly Surface[] = [
	{
		plugin: "builtin:people",
		paths: ["/x/builtin/people", "/x/builtin/people/groups"],
		nav: ["/x/builtin/people", "/x/builtin/people/groups"],
	},
	{
		plugin: "builtin:attendance",
		paths: ["/x/builtin/attendance/statistics"],
	},
	{
		// No navigation link: the jobs link shows only to a user who may print on a printer (`ctx.availability`),
		// and this matrix configures none. The printer's own tests cover the link.
		plugin: "builtin:printer",
		paths: ["/x/builtin/printer/jobs"],
	},
	{
		plugin: "builtin:todos",
		paths: ["/x/builtin/todos", "/x/builtin/todos/all"],
		nav: ["/x/builtin/todos"],
	},
	{
		plugin: "builtin:motions",
		paths: ["/x/builtin/motions"],
		nav: ["/x/builtin/motions"],
	},
	{
		plugin: "builtin:calendar",
		paths: ["/x/builtin/calendar/events"],
		nav: ["/x/builtin/calendar/events"],
	},
	{
		plugin: "builtin:search",
		paths: ["/x/builtin/search"],
		nav: ["/x/builtin/search"],
	},
	{
		plugin: "builtin:retention",
		paths: ["/x/builtin/retention"],
		nav: ["/x/builtin/retention"],
	},
];
