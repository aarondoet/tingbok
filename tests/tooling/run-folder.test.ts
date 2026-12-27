import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import app from "../../vitest.config.ts";
import official from "../../vitest.official.config.ts";

const HELPER = resolve(import.meta.dirname, "../helpers/run-folder.ts");
const SETUP = "tests/helpers/run-folder.ts";

/** Runs the setup in another process whose temporary folder is `parent`, then `code`. */
const inOtherProcess = (parent: string, code: string) =>
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			`import { mkdtempSync, writeFileSync } from "node:fs";
			import { tmpdir } from "node:os";
			import { join } from "node:path";
			import setup from ${JSON.stringify(HELPER)};
			setup();
			${code}`,
		],
		{
			encoding: "utf8",
			env: { ...process.env, TMPDIR: parent },
		},
	);

describe("the temporary folder of a test run", () => {
	it("holds the temporary files of the tests and of the programs they start", () => {
		expect(basename(tmpdir())).toMatch(/^tingbok-tests-/);
		const child = execFileSync(
			process.execPath,
			["-p", "require('node:os').tmpdir()"],
			{ encoding: "utf8" },
		);
		expect(child.trim()).toBe(tmpdir());
	});

	it("is deleted with everything in it when the run ends", () => {
		const parent = realpathSync(mkdtempSync(join(tmpdir(), "run-folder-")));
		const used = inOtherProcess(
			parent,
			`const folder = mkdtempSync(join(tmpdir(), "left-behind-"));
			writeFileSync(join(folder, "file"), "");
			process.stdout.write(folder);`,
		);
		expect(dirname(dirname(used))).toBe(parent);
		expect(existsSync(used)).toBe(false);
		expect(readdirSync(parent)).toEqual([]);
	});

	it("is deleted when the run fails, too", () => {
		const parent = mkdtempSync(join(tmpdir(), "run-folder-"));
		expect(() => inOtherProcess(parent, "process.exit(3);")).toThrow(
			expect.objectContaining({ status: 3 }),
		);
		expect(readdirSync(parent)).toEqual([]);
	});

	it("is one folder, however many projects of a run set it up", () => {
		const parent = mkdtempSync(join(tmpdir(), "run-folder-"));
		const seen = inOtherProcess(
			parent,
			`const first = tmpdir();
			setup();
			process.stdout.write(String(first === tmpdir()));`,
		);
		expect(seen).toBe("true");
		expect(readdirSync(parent)).toEqual([]);
	});

	it("is set up by every project of both configurations", () => {
		for (const config of [app, official]) {
			const projects = config.test?.projects ?? [];
			expect(projects.length).toBeGreaterThan(0);
			for (const project of projects) {
				if (typeof project !== "object" || !("test" in project))
					throw new Error("A project without test options.");
				expect(project.test?.globalSetup, String(project.test?.name)).toContain(
					SETUP,
				);
			}
		}
	});
});
