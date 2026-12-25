import { parse } from "yaml";

/**
 * The names of a YAML list, trimmed; anything else has none. It needs a package, so that the fixture proves
 * the installation from the plugin's own lockfile and the bundling.
 */
export function namesOf(text: string): string[] {
	const list: unknown = parse(text);
	if (!Array.isArray(list)) return [];
	return list.map((name) => String(name).trim());
}
