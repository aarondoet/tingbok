import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	binaryPathOf,
	copyBinaries,
	fetchPluginBinaries,
	PLUGIN_BINARIES_DIR,
} from "./binaries.ts";

describe("the programs of the plugins in a build", () => {
	it("are fetched once, and copied to a place named by the plugin", async () => {
		const root = mkdtempSync(join(tmpdir(), "tingbok-binaries-"));
		writeFileSync(join(root, "tool"), "#!/bin/sh\necho tool\n");
		execFileSync("tar", ["-czf", "tool.tar.gz", "tool"], { cwd: root });
		const archive = new Uint8Array(readFileSync(join(root, "tool.tar.gz")));
		const source = {
			url: "https://example.org/tool.tar.gz",
			sha256: createHash("sha256").update(archive).digest("hex"),
			file: "tool",
		};
		const files = await fetchPluginBinaries(
			[
				{ id: "acme:tools", binaries: { tool: { "linux-x64": source } } },
				{ id: "acme:none" },
			],
			root,
			{ platform: "linux-x64", download: async () => archive },
		);
		expect(files).toEqual([
			{ id: "acme:tools", name: "tool", path: expect.stringContaining(root) },
		]);

		const stale = join(root, PLUGIN_BINARIES_DIR, "old", "gone");
		mkdirSync(stale, { recursive: true });
		copyBinaries(files, root);
		expect(binaryPathOf("acme:tools", "tool")).toBe(
			"build/plugin-binaries/acme/tools/tool",
		);
		const copy = join(root, binaryPathOf("acme:tools", "tool"));
		expect(execFileSync(copy, { encoding: "utf8" })).toBe("tool\n");
		expect(existsSync(stale)).toBe(false);
	});
});
