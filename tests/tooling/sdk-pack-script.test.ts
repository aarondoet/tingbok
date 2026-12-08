import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");

describe("npm run pack -w @tingbok/plugin-sdk", () => {
	it("builds the SDK and packs dist/ into build/sdk/, also when build/ does not exist yet", () => {
		const { version } = JSON.parse(
			readFileSync(join(ROOT, "packages/plugin-sdk/package.json"), "utf8"),
		) as { version: string };
		const folder = join(ROOT, "build/sdk");
		const tarball = join(folder, `tingbok-plugin-sdk-${version}.tgz`);
		rmSync(folder, { recursive: true, force: true });

		execFileSync("npm", ["run", "pack", "-w", "@tingbok/plugin-sdk"], {
			cwd: ROOT,
			stdio: "pipe",
		});

		expect(existsSync(tarball)).toBe(true);
	}, 120_000);

	it("still refuses to pack the workspace folder itself", () => {
		expect(() =>
			execFileSync("npm", ["pack", "-w", "@tingbok/plugin-sdk", "--dry-run"], {
				cwd: ROOT,
				stdio: "pipe",
			}),
		).toThrow("Pack dist/ instead");
	});
});
