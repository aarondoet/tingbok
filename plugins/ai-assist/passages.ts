/* Which passages of a transcript belong to an agenda item. Pure: the server and the panel use it. */

/** The passages of an item: from its start to the next start of another one. */
export function passagesFor<T>(
	anchor: string,
	{
		starts,
		passages,
	}: { starts: ReadonlyMap<string, number>; passages: readonly T[] },
): T[] {
	const from = starts.get(anchor);
	if (from === undefined) return [];
	const later = [...starts.values()].filter((index) => index > from);
	return passages.slice(from, Math.min(passages.length, ...later));
}
