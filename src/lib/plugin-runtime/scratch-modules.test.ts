import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { linkNodeModules } from "./scratch-modules.ts";

let folder: string;
beforeEach(() => {
	folder = realpathSync(mkdtempSync(join(tmpdir(), "scratch-modules-")));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it("leads the repository's own packages to the scratch copy, and every other one to where it is installed", () => {
	const root = join(folder, "app");
	const host = join(folder, "scratch");
	const modules = join(root, "node_modules");
	for (const dir of [
		"packages/sdk",
		"node_modules/@acme/ui",
		"node_modules/yaml",
	])
		mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "packages/sdk/index.js"), "release");
	writeFileSync(join(modules, ".package-lock.json"), "{}");
	// As npm links a workspace.
	symlinkSync("../../packages/sdk", join(modules, "@acme/sdk"));
	symlinkSync("../packages/sdk", join(modules, "sdk"));
	cpSync(join(root, "packages"), join(host, "packages"), { recursive: true });

	linkNodeModules(modules, join(host, "node_modules"));

	const real = (path: string) => realpathSync(join(host, "node_modules", path));
	expect(real("@acme/sdk")).toBe(join(host, "packages/sdk"));
	expect(real("sdk")).toBe(join(host, "packages/sdk"));
	expect(real("@acme/ui")).toBe(join(modules, "@acme/ui"));
	expect(real("yaml")).toBe(join(modules, "yaml"));
	expect(
		readFileSync(join(host, "node_modules/.package-lock.json"), "utf8"),
	).toBe("{}");
});
