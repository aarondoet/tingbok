/*
 * The people directory the lint checks mentions against, asked through the hooks engine. The
 * `lint.directory` point is a collect point: each provider answers with a list, and the lists are
 * joined. The adapter takes the engine's `run`, so the syntax layer (pure and isomorphic) does not
 * import it.
 */
import type { DirectoryEntry } from "@tingbok/plugin-sdk";

/** The engine's `run`, for the directory point. */
export type RunDirectoryHook = (
	point: "lint.directory",
	payload: Record<never, never>,
) => Promise<unknown>;

/** Every provider's directory entries, in the order the providers answered; undefined while no plugin provides any. */
export async function lintDirectoryFrom(
	run: RunDirectoryHook,
): Promise<DirectoryEntry[] | undefined> {
	const lists = (await run("lint.directory", {})) as DirectoryEntry[][];
	return lists.length === 0 ? undefined : lists.flat();
}
