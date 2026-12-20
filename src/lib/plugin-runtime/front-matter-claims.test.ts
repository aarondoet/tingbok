import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { type ClaimEntry, frontMatterClaimsOf } from "./front-matter-claims.ts";

const entries: ClaimEntry[] = [
	{ id: "a:one", manifest: { frontmatter: { place: v.string() } } },
	{ id: "a:two", manifest: {} },
	{ id: "a:three", manifest: { frontmatter: {} } },
	{ id: "a:four", manifest: { frontmatter: { list: v.array(v.string()) } } },
];

describe("the front-matter claims of the running plugins", () => {
	it("lists the plugins that declare keys, in the order of the running plugins", () => {
		expect(
			frontMatterClaimsOf(["a:four", "a:two", "a:one"], entries).map(
				(claim) => [claim.pluginId, Object.keys(claim.keys)],
			),
		).toEqual([
			["a:four", ["list"]],
			["a:one", ["place"]],
		]);
	});

	it("leaves out a plugin that does not run, one without keys and one that is not bundled", () => {
		expect(frontMatterClaimsOf(["a:three", "a:missing"], entries)).toEqual([]);
		expect(frontMatterClaimsOf([], entries)).toEqual([]);
	});
});
