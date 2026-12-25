/*
 * The `node_modules` of the image builder's scratch copy. The installed packages are linked, not copied. npm's
 * links to this repository's own packages (the workspaces, such as `@tingbok/plugin-sdk`) are made again with
 * their relative targets, so that they lead to the scratch copy's packages. A link to the whole folder would
 * lead them to the release sources: the build would then hold the SDK twice, once through its package name and
 * once through the app's own files, and a page would show message keys instead of texts.
 */
import {
	mkdirSync,
	readdirSync,
	readlinkSync,
	symlinkSync,
	type Dirent,
} from "node:fs";
import { join } from "node:path";

function link(entry: Dirent, from: string, to: string): void {
	const source = join(from, entry.name);
	symlinkSync(
		entry.isSymbolicLink() ? readlinkSync(source) : source,
		join(to, entry.name),
	);
}

/** Makes the folder `to` with everything `from` (a `node_modules`) holds. */
export function linkNodeModules(from: string, to: string): void {
	mkdirSync(to, { recursive: true });
	for (const entry of readdirSync(from, { withFileTypes: true })) {
		// A scope holds packages of its own, and some of them may be workspaces.
		if (entry.isDirectory() && entry.name.startsWith("@")) {
			linkNodeModules(join(from, entry.name), join(to, entry.name));
		} else link(entry, from, to);
	}
}
