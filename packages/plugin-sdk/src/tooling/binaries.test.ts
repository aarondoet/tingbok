import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentPlatform, fetchBinaries, parseBinaries } from "./binaries.ts";

const DIGEST = "0".repeat(64);
const source = {
	url: "https://example.org/tool-1.0.tar.gz",
	sha256: DIGEST,
	file: "tool-1.0/bin/tool",
};

afterEach(() => vi.unstubAllGlobals());

describe("the binaries field of a package.json", () => {
	it("is read by name and platform", () => {
		const field = { tool: { "linux-x64": source, "linux-arm64": source } };
		expect(parseBinaries(field, "p")).toEqual(field);
	});

	it.each([
		["must be an object", ["tool"]],
		["must be an object", null],
		['"Tool_1" may have lower-case letters', { Tool_1: {} }],
		["tool must name at least one platform", { tool: {} }],
		["tool must name at least one platform", { tool: "https://x" }],
		["tool.linux needs a platform", { tool: { linux: source } }],
		["tool.linux-x64 needs", { tool: { "linux-x64": "https://x" } }],
	])("is refused: %s", (message, field) => {
		expect(() => parseBinaries(field, "p")).toThrow(message);
	});

	it.each([
		{ url: "http://example.org/tool.tar.gz" },
		{ url: 1 },
		{ sha256: "abc" },
		{ sha256: 1 },
		{ file: "/bin/tool" },
		{ file: "../tool" },
		{ file: "" },
		{ file: 1 },
	])("refuses a source with %o", (wrong) => {
		const field = { tool: { "linux-x64": { ...source, ...wrong } } };
		expect(() => parseBinaries(field, "p")).toThrow(
			"p: tingbokPlugin.binaries.tool.linux-x64 needs",
		);
	});
});

/** An archive with one program, as a release has it. */
function release() {
	const dir = mkdtempSync(join(tmpdir(), "plugin-release-"));
	mkdirSync(join(dir, "tool-1.0/bin"), { recursive: true });
	writeFileSync(join(dir, "tool-1.0/bin/tool"), "#!/bin/sh\necho tool\n");
	writeFileSync(join(dir, "tool-1.0/README"), "not needed");
	execFileSync("tar", ["-czf", "tool.tar.gz", "tool-1.0"], { cwd: dir });
	const bytes = new Uint8Array(readFileSync(join(dir, "tool.tar.gz")));
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	return { bytes, source: { ...source, sha256 } };
}

const cache = () => join(mkdtempSync(join(tmpdir(), "plugin-cache-")), "cache");
const pluginWith = (given: typeof source, platform = "linux-x64") => ({
	id: "acme:tools",
	binaries: { tool: { [platform]: given } },
});

describe("fetchBinaries", () => {
	it("unpacks the program, ready to run, and fetches it once", async () => {
		const { bytes, source } = release();
		const cacheDir = cache();
		const download = vi.fn(async () => bytes);
		const options = { cacheDir, platform: "linux-x64", download };
		const { tool } = await fetchBinaries(pluginWith(source), options);
		expect(execFileSync(tool!, { encoding: "utf8" })).toBe("tool\n");
		// Nothing else stays of the archive.
		expect(readdirSync(cacheDir)).toEqual([source.sha256]);
		expect(readdirSync(join(cacheDir, source.sha256))).toEqual(["tool"]);

		expect(await fetchBinaries(pluginWith(source), options)).toEqual({ tool });
		expect(download).toHaveBeenCalledExactlyOnceWith(source.url);
	});

	it("needs nothing for a plugin without programs", async () => {
		expect(await fetchBinaries({ id: "a:b" }, { cacheDir: cache() })).toEqual(
			{},
		);
	});

	it("names the platforms a program is offered for", async () => {
		await expect(
			fetchBinaries(pluginWith(source, "plan9-mips"), { cacheDir: cache() }),
		).rejects.toThrow(
			`acme:tools: the program tool is offered for plan9-mips, not for ${currentPlatform()}`,
		);
	});

	it("refuses an archive with another digest, and keeps nothing of it", async () => {
		const { bytes } = release();
		const cacheDir = cache();
		await expect(
			fetchBinaries(pluginWith(source), {
				cacheDir,
				platform: "linux-x64",
				download: async () => bytes,
			}),
		).rejects.toThrow(
			/could not be fetched: its SHA-256 digest is .*, not 0+$/,
		);
		expect(existsSync(cacheDir)).toBe(false);
	});

	it("says so when the archive does not hold the file", async () => {
		const { bytes, source } = release();
		const cacheDir = cache();
		await expect(
			fetchBinaries(pluginWith({ ...source, file: "tool-1.0/other" }), {
				cacheDir,
				platform: "linux-x64",
				download: async () => bytes,
			}),
		).rejects.toThrow(/could not be fetched: .*tool-1\.0\/other/s);
		expect(readdirSync(cacheDir)).toEqual([]);
	});

	it("downloads with fetch, and reports what the server answered", async () => {
		const { bytes, source } = release();
		const platform = "linux-x64";
		vi.stubGlobal("fetch", async () => new Response(bytes));
		const { tool } = await fetchBinaries(pluginWith(source), {
			cacheDir: cache(),
			platform,
		});
		expect(existsSync(tool!)).toBe(true);
		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
		await expect(
			fetchBinaries(pluginWith(source), { cacheDir: cache(), platform }),
		).rejects.toThrow("the server answered 404");
	});
});
