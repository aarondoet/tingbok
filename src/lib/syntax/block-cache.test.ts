/*
 * The block cache (SPEC §4.11, "Per block"): one entry per distinct agenda block text of the
 * current document, entries dropped once the text no longer contains them, and a registry change
 * clears everything.
 */
import { describe, expect, it } from "vitest";
import { BlockCache, hash128 } from "./block-cache.ts";

describe("hash128", () => {
	it("is deterministic and gives 32 hex digits", () => {
		expect(hash128("## One")).toBe(hash128("## One"));
		expect(hash128("## One")).toMatch(/^[0-9a-f]{32}$/);
	});

	it("separates texts that differ in one character, in order and in length", () => {
		const texts = ["", "a", "b", "ab", "ba", "## One", "## Ono", "## One "];
		const hashes = new Set(texts.map(hash128));
		expect(hashes.size).toBe(texts.length);
	});
});

describe("BlockCache", () => {
	it("returns what was stored under a text, and nothing for another text", () => {
		const cache = new BlockCache<string>("v1");
		expect(cache.get("## A")).toBeUndefined();
		cache.set("## A", "parsed A");
		expect(cache.get("## A")).toBe("parsed A");
		expect(cache.get("## B")).toBeUndefined();
		expect(cache.size).toBe(1);
	});

	it("replaces the entry of a text on set", () => {
		const cache = new BlockCache<string>("v1");
		cache.set("## A", "first");
		cache.set("## A", "second");
		expect(cache.get("## A")).toBe("second");
		expect(cache.size).toBe(1);
	});

	it("drops entries that the current document no longer contains", () => {
		const cache = new BlockCache<string>("v1");
		for (const text of ["## A", "## B", "## C"]) {
			cache.set(text, text);
		}
		cache.retain(["## A", "## C"]);
		expect(cache.size).toBe(2);
		expect(cache.get("## B")).toBeUndefined();
	});

	it("keeps one entry per distinct text, so identical blocks share it", () => {
		const cache = new BlockCache<string>("v1");
		for (const text of ["## Same\n", "## Same\n", "## Other\n"]) {
			cache.set(text, text);
		}
		expect(cache.size).toBe(2);
	});

	it("clears every entry when the registry fingerprint changes", () => {
		const cache = new BlockCache<string>("v1");
		cache.set("## A", "under v1");
		cache.setFingerprint("v1");
		expect(cache.size).toBe(1);
		cache.setFingerprint("v2");
		expect(cache.size).toBe(0);
		expect(cache.get("## A")).toBeUndefined();
	});

	it("keys entries by the fingerprint as well as the text", () => {
		const cache = new BlockCache<string>("v1");
		cache.set("## A", "under v1");
		cache.setFingerprint("v2");
		cache.set("## A", "under v2");
		expect(cache.get("## A")).toBe("under v2");
		expect(cache.size).toBe(1);
	});
});
