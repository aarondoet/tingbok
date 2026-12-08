/*
 * The outcome of an enable or disable, carried to the plugin admin page in its URL. The change raises
 * the activation epoch, so the page reloads at once, which a form's result would not survive.
 */
export type PluginChange = {
	id: string;
	/** Whether the plugin was enabled; otherwise it was disabled. */
	enabled: boolean;
	/** The plugins that started or stopped along with it. */
	also: string[];
};

/** The plugin admin page that reports `change`. */
export function changePath({ id, enabled, also }: PluginChange): string {
	const query = new URLSearchParams({ [enabled ? "enabled" : "disabled"]: id });
	for (const other of also) query.append("also", other);
	return `/admin/plugins?${query}`;
}

/**
 * The change a page's query reports. Anyone can write a URL, so only the ids of `plugins` are named.
 */
export function changeOf(
	query: URLSearchParams,
	plugins: readonly { id: string }[],
): PluginChange | undefined {
	const known = new Set(plugins.map((plugin) => plugin.id));
	const enabled = query.get("enabled");
	const id = enabled ?? query.get("disabled");
	if (id === null || !known.has(id)) return undefined;
	return {
		id,
		enabled: enabled !== null,
		also: query.getAll("also").filter((other) => known.has(other)),
	};
}
