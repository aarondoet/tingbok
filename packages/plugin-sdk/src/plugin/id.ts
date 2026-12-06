/** A plugin id: `<namespace>:<name>`, such as `builtin:todos` or `myorg:budget-report`. */
export type PluginId = `${string}:${string}`;

/** The id grammar. */
export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/;

/** The namespace reserved for the plugins in the Tingbok repository. */
export const BUILTIN_NAMESPACE = "builtin";

export function isPluginId(value: unknown): value is PluginId {
	return typeof value === "string" && PLUGIN_ID_PATTERN.test(value);
}

/** Splits a plugin id into its namespace and name; throws for an invalid id. */
export function parsePluginId(id: string): { namespace: string; name: string } {
	if (!isPluginId(id)) {
		throw new TypeError(
			`"${id}" is not a plugin id: use <namespace>:<name> with lowercase letters, digits and hyphens`,
		);
	}
	const [namespace, name] = id.split(":") as [string, string];
	return { namespace, name };
}
