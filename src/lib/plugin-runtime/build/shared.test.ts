import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import sdk from "../../../../packages/plugin-sdk/package.json" with { type: "json" };
import { sharedPackages } from "./shared.ts";

const MODULES = join(import.meta.dirname, "../../../../node_modules");

const dependenciesOf = (name: string): string[] =>
	Object.keys(
		(
			JSON.parse(
				readFileSync(join(MODULES, name, "package.json"), "utf8"),
			) as { dependencies?: Record<string, string> }
		).dependencies ?? {},
	);

describe("sharedPackages", () => {
	const shared = sharedPackages(sdk);

	it("names the SDK and all of its peers", () => {
		expect(shared).toEqual(
			expect.arrayContaining([
				"@tingbok/plugin-sdk",
				"@tiptap/pm",
				"@codemirror/state",
				"svelte",
				"valibot",
			]),
		);
	});

	it("names every ProseMirror and Lezer package under the editor peers", () => {
		const below = shared
			.filter((name) => /^@(codemirror|tiptap)\//.test(name))
			.flatMap(dependenciesOf)
			.filter((name) => /^(prosemirror-|@lezer\/)/.test(name));
		expect(below).not.toEqual([]);
		expect(below.filter((name) => !shared.includes(name))).toEqual([]);
	});

	it("names only packages the app has, because they resolve from nowhere else", () => {
		expect(
			shared.filter((name) => !existsSync(join(MODULES, name, "package.json"))),
		).toEqual([]);
	});
});
