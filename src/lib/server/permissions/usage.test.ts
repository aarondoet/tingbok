/*
 * The `uses` of core's permissions (the permissions overview shows them): every production file
 * that names a core permission must be listed, and every listed file must exist and name it.
 * Test files, the permissions module itself and the test-only routes do not count as uses.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { corePermissions } from "./core.ts";

const root = resolve(import.meta.dirname, "../../../..");

/** Directories whose files never count as a use. */
const EXCLUDED_DIRECTORIES = [
	"src/lib/server/permissions",
	"src/routes/(test)",
	"src/lib/i18n/generated",
];

/** Every production source file under `src/`, as repository paths with forward slashes. */
function productionFiles(): string[] {
	const found: string[] = [];
	const visit = (directory: string): void => {
		for (const entry of readdirSync(join(root, directory), {
			withFileTypes: true,
		})) {
			const path = `${directory}/${entry.name}`;
			if (entry.isDirectory()) {
				if (!EXCLUDED_DIRECTORIES.includes(path)) visit(path);
				continue;
			}
			if (
				/\.(ts|svelte)$/.test(entry.name) &&
				!/\.(svelte\.)?test\.ts$/.test(entry.name)
			) {
				found.push(path);
			}
		}
	};
	visit("src");
	return found.sort();
}

/** The id as a whole word: `core:protocol.read` does not match `core:protocol.read-internal`. */
const mentions = (id: string) =>
	new RegExp(`${id.replace(/[.]/g, "\\.")}(?![a-z0-9-]|\\.[a-z0-9])`);

describe("the declared uses of core's permissions", () => {
	const files = productionFiles();
	const text = new Map(
		files.map((file) => [file, readFileSync(join(root, file), "utf8")]),
	);

	it("lists every production file that names the permission, and only those", () => {
		for (const def of corePermissions.permissions) {
			const expected = files.filter((file) =>
				mentions(def.id).test(text.get(file)!),
			);
			expect([...(def.uses ?? [])].sort(), def.id).toEqual(expected);
		}
	});

	it("lists only files that exist", () => {
		for (const def of corePermissions.permissions) {
			for (const use of def.uses ?? []) {
				expect(existsSync(join(root, use)), `${def.id} → ${use}`).toBe(true);
			}
		}
	});
});
