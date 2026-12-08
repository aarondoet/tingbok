import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPluginFolder, hostSdkVersion, runHostChecks } from "./check.ts";
import { fileDependencies, hostFilesIn, hostOf } from "./host.ts";
import { main, sdkRoot } from "./index.ts";
import { newPlugin, sdkTarballUrl } from "./new.ts";

const TEMPLATE = resolve(sdkRoot(), "template");

function scratch(): string {
	return mkdtempSync(join(tmpdir(), "plugin-cli-"));
}

/** A plugin folder: a copy-free minimal plugin that passes the folder checks. */
function plugin(dir: string, extra: Record<string, string> = {}): string {
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({
			name: "fixture",
			tingbokPlugin: { id: "fixture:one", manifest: "./manifest.ts" },
		}),
	);
	writeFileSync(join(dir, "manifest.ts"), "");
	for (const [name, text] of Object.entries(extra)) {
		writeFileSync(join(dir, name), text);
	}
	return dir;
}

function run(
	argv: string[],
	cwd: string,
	sdk?: () => string,
	runHost?: typeof runHostChecks,
) {
	const out: string[] = [];
	const err: string[] = [];
	const code = main(argv, {
		cwd,
		out: (l) => out.push(l),
		err: (l) => err.push(l),
		sdk,
		runHost,
	});
	return { code, out, err };
}

describe("tingbok-plugin new", () => {
	it("writes the template into a folder named after the plugin, with the id, the tarball and the apiVersion", () => {
		const cwd = scratch();
		const result = run(["new", "acme:budget"], cwd);
		expect(result).toEqual({
			code: 0,
			out: [`tingbok-plugin new: wrote ${join(cwd, "budget")}`],
			err: [],
		});
		const folder = join(cwd, "budget");
		const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
		expect(pkg.name).toBe("acme-budget");
		expect(pkg.tingbokPlugin.id).toBe("acme:budget");
		expect(pkg.dependencies["@tingbok/plugin-sdk"]).toBe(
			sdkTarballUrl("0.0.0", "0.0.0"),
		);
		expect(readFileSync(join(folder, "manifest.ts"), "utf8")).toContain(
			'id: "acme:budget"',
		);
		expect(readFileSync(join(folder, "manifest.ts"), "utf8")).toContain(
			'apiVersion: "^0.0.0"',
		);
		expect(readFileSync(join(folder, ".gitignore"), "utf8")).toContain(
			"i18n.gen.*",
		);
		expect(existsSync(join(folder, "gitignore"))).toBe(false);
		expect(readFileSync(join(folder, "README.md"), "utf8")).toContain(
			"../budget",
		);
		expect(readFileSync(join(folder, "README.md"), "utf8")).toContain(
			"/x/acme/budget/hello",
		);
	});

	it("writes server and client entries, a page and its test", () => {
		const cwd = scratch();
		run(["new", "acme:budget"], cwd);
		const folder = join(cwd, "budget");
		const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
		expect(pkg.tingbokPlugin).toMatchObject({
			server: "./server.ts",
			client: "./client.ts",
		});
		expect(pkg.scripts.test).toBe("vitest run");
		for (const file of [
			"client.ts",
			"Hello.svelte",
			"vitest.config.ts",
			"tests/database.ts",
			"tests/plugin.test.ts",
		]) {
			expect(existsSync(join(folder, file))).toBe(true);
		}
		const test = readFileSync(join(folder, "tests/plugin.test.ts"), "utf8");
		expect(test).toContain('id: "acme:budget"');
		expect(test).not.toContain("example:plugin");
	});

	it("refuses an invalid id, the builtin namespace and a missing id", () => {
		const cwd = scratch();
		expect(run(["new", "nonsense"], cwd).err[0]).toMatch(/is not a plugin id/);
		expect(run(["new", "builtin:todos"], cwd).err[0]).toBe(
			"tingbok-plugin: the namespace builtin is reserved for this repository",
		);
		expect(run(["new"], cwd).code).toBe(2);
	});

	it("refuses a folder inside a host checkout", () => {
		const host = scratch();
		writeFileSync(
			join(host, "plugins.config.ts"),
			"export const plugins = [];",
		);
		const result = run(["new", "acme:inside"], join(host, "sub"));
		expect(result.code).toBe(1);
		expect(result.err[0]).toMatch(/is inside the host checkout/);
	});

	it("refuses a folder that already holds files, and accepts an empty one", () => {
		const cwd = scratch();
		mkdirSync(join(cwd, "taken"));
		writeFileSync(join(cwd, "taken", "x.txt"), "");
		expect(run(["new", "acme:taken"], cwd).err[0]).toMatch(
			/already exists and is not empty/,
		);
		mkdirSync(join(cwd, "empty"));
		expect(run(["new", "acme:empty"], cwd).code).toBe(0);
	});

	it("uses the package of the SDK for the version when no sdk is given", () => {
		expect(() =>
			newPlugin({
				id: "acme:x",
				cwd: scratch(),
				templateDir: TEMPLATE,
				version: "1.2.3",
			}),
		).not.toThrow();
		expect(sdkTarballUrl("1.2.3", "1.2.3")).toBe(
			"https://github.com/aarondoet/tingbok/releases/download/v1.2.3/plugin-sdk-1.2.3.tgz",
		);
	});

	it("reports a missing SDK package", () => {
		expect(() => sdkRoot(scratch())).toThrow(
			"the plugin SDK package was not found",
		);
		const other = scratch();
		writeFileSync(join(other, "package.json"), JSON.stringify({ name: "x" }));
		expect(() => sdkRoot(other)).toThrow(
			"the plugin SDK package was not found",
		);
		expect(run(["new", "acme:none"], scratch(), () => scratch()).code).toBe(1);
	});
});

describe("tingbok-plugin check", () => {
	it("passes on the template as shipped", () => {
		const result = run(["check", TEMPLATE], "/");
		expect(result).toEqual({
			code: 0,
			out: [`tingbok-plugin check: ${TEMPLATE} passes`],
			err: [],
		});
	});

	it("fails on each host file planted in a plugin folder", () => {
		for (const name of [
			"plugins.local.ts",
			"plugins.config.ts",
			".env",
			".env.development.local",
		]) {
			const dir = plugin(scratch(), { [name]: "" });
			const result = run(["check", dir], "/");
			expect(result.code).toBe(1);
			expect(result.err).toEqual([
				`tingbok-plugin check: ${name} is a host file and must not be in a plugin folder`,
			]);
		}
		for (const name of [".dev", "build"]) {
			const dir = plugin(scratch());
			mkdirSync(join(dir, name));
			expect(run(["check", dir], "/").code).toBe(1);
		}
		expect(hostFilesIn(plugin(scratch()))).toEqual([]);
	});

	it("fails on a file: dependency", () => {
		const dir = scratch();
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				tingbokPlugin: { id: "fixture:one", manifest: "./manifest.ts" },
				dependencies: {
					"@tingbok/plugin-sdk": "file:../tingbok/packages/plugin-sdk",
				},
				devDependencies: { other: 1 },
				peerDependencies: null,
			}),
		);
		writeFileSync(join(dir, "manifest.ts"), "");
		const result = run(["check", dir], "/");
		expect(result.code).toBe(1);
		expect(result.err[0]).toMatch(
			/file: dependency points into a host checkout/,
		);
		expect(fileDependencies(dir)).toEqual([
			"@tingbok/plugin-sdk: file:../tingbok/packages/plugin-sdk",
		]);
	});

	it("fails on an unreadable package.json and on invalid messages", () => {
		const broken = scratch();
		writeFileSync(join(broken, "package.json"), "{ not json");
		const brokenResult = run(["check", broken], "/");
		expect(brokenResult.code).toBe(1);
		expect(brokenResult.err.length).toBeGreaterThan(0);

		const noField = scratch();
		writeFileSync(join(noField, "package.json"), "{}");
		expect(run(["check", noField], "/").err[0]).toMatch(
			/has no tingbokPlugin field/,
		);

		const badMessages = plugin(scratch());
		mkdirSync(join(badMessages, "messages"));
		writeFileSync(join(badMessages, "messages", "en.json"), "[1]");
		expect(run(["check", badMessages], "/").err[0]).toMatch(
			/must be a JSON object/,
		);
		expect(checkPluginFolder(badMessages).length).toBe(1);
	});

	it("checks the current folder when no folder is given", () => {
		expect(run(["check"], TEMPLATE).code).toBe(0);
	});

	it("checks a host and rejects a folder that is not one", () => {
		const host = scratch();
		writeFileSync(join(host, "plugins.config.ts"), "");
		mkdirSync(join(host, "packages/plugin-sdk"), { recursive: true });
		writeFileSync(
			join(host, "packages/plugin-sdk/package.json"),
			JSON.stringify({ version: "1.4.0" }),
		);
		expect(hostSdkVersion(host)).toBe("1.4.0");
		// The fake host has no plugin checks, so the host's verdict fails the check.
		expect(run(["check", TEMPLATE, "--host", host], "/").code).toBe(1);

		writeFileSync(
			join(host, "packages/plugin-sdk/package.json"),
			JSON.stringify({ version: "x" }),
		);
		expect(() => hostSdkVersion(host)).toThrow(/not a SemVer version/);
		expect(() => hostSdkVersion(scratch())).toThrow(/is not a host checkout/);
		expect(run(["check", TEMPLATE, "--host", scratch()], "/").err[0]).toMatch(
			/is not a host checkout/,
		);
	});

	it("runs the host's plugin checks on the folder and reports their lines", () => {
		const host = scratch();
		const calls: unknown[][] = [];
		const passing = runHostChecks(host, TEMPLATE, ((...args: unknown[]) => {
			calls.push(args);
			return { status: 0, stdout: "ok one\n\nok two\n", stderr: "" };
		}) as never);
		expect(passing).toEqual({ ok: true, lines: ["ok one", "ok two"] });
		expect(calls[0]).toEqual([
			process.execPath,
			[join(host, "scripts/plugin-versions.ts"), "--plugin", TEMPLATE],
			expect.objectContaining({ cwd: host }),
		]);
		const failing = runHostChecks(host, TEMPLATE, (() => ({
			status: 1,
			stdout: null,
			stderr: "FAIL snapshot\n",
		})) as never);
		expect(failing).toEqual({ ok: false, lines: ["FAIL snapshot"] });
		const missing = runHostChecks(host, TEMPLATE, (() => ({
			status: null,
			stdout: "",
			stderr: "",
			error: new Error("spawn failed"),
		})) as never);
		expect(missing).toEqual({ ok: false, lines: ["spawn failed"] });
	});

	it("fails check --host when the host's plugin checks fail", () => {
		const host = scratch();
		writeFileSync(join(host, "plugins.config.ts"), "");
		mkdirSync(join(host, "packages/plugin-sdk"), { recursive: true });
		writeFileSync(
			join(host, "packages/plugin-sdk/package.json"),
			JSON.stringify({ version: "0.0.0" }),
		);
		// The host has no scripts folder, so its check cannot run: the failure is reported, not thrown.
		const result = run(["check", TEMPLATE, "--host", host], "/");
		expect(result.code).toBe(1);
		expect(result.err.length).toBeGreaterThan(0);
	});

	it("prints the host's passing lines and succeeds when the host passes", () => {
		const host = scratch();
		writeFileSync(join(host, "plugins.config.ts"), "");
		mkdirSync(join(host, "packages/plugin-sdk"), { recursive: true });
		writeFileSync(
			join(host, "packages/plugin-sdk/package.json"),
			JSON.stringify({ version: "0.0.0" }),
		);
		const result = run(
			["check", TEMPLATE, "--host", host],
			"/",
			undefined,
			() => ({ ok: true, lines: ["ok: snapshot"] }),
		);
		expect(result).toEqual({
			code: 0,
			out: [
				"tingbok-plugin check: ok: snapshot",
				`tingbok-plugin check: ${TEMPLATE} passes`,
			],
			err: [],
		});
	});

	it("prints usage for a missing --host value or extra folders", () => {
		expect(run(["check", "--host"], "/").code).toBe(2);
		expect(run(["check", "a", "b"], "/").code).toBe(2);
	});
});

describe("host detection", () => {
	it("finds the host checkout of a folder inside it, and none outside one", () => {
		const host = scratch();
		writeFileSync(join(host, "plugins.config.ts"), "");
		mkdirSync(join(host, "a", "b"), { recursive: true });
		expect(hostOf(join(host, "a", "b"))).toBe(host);
		expect(hostOf(scratch())).toBeUndefined();
	});

	it("ignores a package.json whose dependency fields are not objects", () => {
		const dir = scratch();
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({ dependencies: null, peerDependencies: "x" }),
		);
		expect(fileDependencies(dir)).toEqual([]);
	});
});

describe("the command", () => {
	it("reports an unknown command with the usage", () => {
		expect(run(["bogus"], "/").code).toBe(2);
	});

	it("uses the given sdk root for new", () => {
		const cwd = scratch();
		expect(run(["new", "acme:sdk"], cwd, () => "/nonexistent").code).toBe(1);
	});
});
