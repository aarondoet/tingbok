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
	distExports,
	distManifest,
	pruneNotShipped,
	rewriteDeclarationSpecifiers,
} from "../../packages/plugin-sdk/scripts/finish-dist.ts";
import { buildCatalogue } from "../../packages/plugin-sdk/scripts/build-catalogue.ts";
import {
	optionalPeers,
	tarballProblems,
} from "../../scripts/sdk-pack-smoke.ts";

/** A tree of files under a fresh folder. */
function tree(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "sdk-packaging-"));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), content);
	}
	return root;
}

const SHIPPED = [
	"package.json",
	"index.js",
	"index.d.ts",
	"ui/theme.css",
	"ui/Button.svelte",
	"bin/tingbok-plugin.js",
	"i18n/runtime.js",
	"catalogue/m/ui_close.js",
	"testing/vite.js",
	"template/package.json",
	"template/manifest.ts",
	"template/client.ts",
	"template/tests/plugin.test.ts",
];

const EXPORTS = {
	".": { types: "./index.d.ts", svelte: "./index.js", default: "./index.js" },
	"./ui/theme.css": "./ui/theme.css",
};

describe("tarballProblems", () => {
	it("accepts a tarball with every required file and every export target", () => {
		expect(tarballProblems(SHIPPED, { exports: EXPORTS })).toEqual([]);
	});

	it("names each missing required file", () => {
		expect(tarballProblems(["index.js"], { exports: {} })).toContain(
			"missing ui/theme.css",
		);
	});

	it("allows the plugin template's TypeScript sources but not other source files", () => {
		expect(
			tarballProblems([...SHIPPED, "template/server.ts"], { exports: {} }),
		).toEqual([]);
		expect(
			tarballProblems([...SHIPPED, "template/messages/en.json"], {
				exports: {},
			}),
		).toEqual([]);
		expect(
			tarballProblems([...SHIPPED, "template/tests/a.test.ts"], {
				exports: {},
			}),
		).toEqual([]);
	});

	it("rejects tests, examples and source files", () => {
		const problems = tarballProblems(
			[
				...SHIPPED,
				"time/index.test.js",
				"ui/A.example.svelte",
				"src/index.ts",
				"scripts/x.js",
				"node_modules/a.js",
				"types.ts",
			],
			{ exports: {} },
		);
		expect(problems).toEqual(
			expect.arrayContaining([
				"test or example file time/index.test.js",
				"test or example file ui/A.example.svelte",
				"source file src/index.ts is in the tarball",
				"source file scripts/x.js is in the tarball",
				"source file node_modules/a.js is in the tarball",
				"TypeScript source types.ts is in the tarball",
			]),
		);
	});

	it("rejects an export whose target is not in the tarball", () => {
		expect(
			tarballProblems(SHIPPED, { exports: { "./time": "./time/index.js" } }),
		).toEqual(["export ./time points at missing time/index.js"]);
	});
});

describe("optionalPeers", () => {
	it("names the optional peers with their ranges and leaves the required ones to npm", () => {
		expect(
			optionalPeers({
				peerDependencies: { svelte: "^5.0.0", "@tiptap/pm": "^3.0.0" },
				peerDependenciesMeta: { "@tiptap/pm": { optional: true } },
			}),
		).toEqual(["@tiptap/pm@^3.0.0"]);
		expect(optionalPeers({})).toEqual([]);
	});
});

describe("distExports and distManifest", () => {
	it("maps workspace sources to dist files, with types and the svelte condition", () => {
		expect(
			distExports({
				".": { svelte: "./src/index.ts", default: "./src/index.ts" },
				"./ui/theme.css": "./src/ui/theme.css",
			}),
		).toEqual({
			".": {
				types: "./index.d.ts",
				svelte: "./index.js",
				default: "./index.js",
			},
			"./ui/theme.css": "./ui/theme.css",
		});
	});

	it("rejects an export without a default target", () => {
		expect(() => distExports({ "./x": { svelte: "./src/x.ts" } })).toThrow(
			"export ./x has no default target",
		);
	});

	it("keeps the identity and peers, the bin wrapper and the files whitelist", () => {
		const manifest = distManifest({
			name: "@tingbok/plugin-sdk",
			version: "0.0.0",
			description: "d",
			private: true,
			type: "module",
			sideEffects: ["**/*.css"],
			exports: EXPORTS,
			peerDependencies: { svelte: "^5.0.0" },
			peerDependenciesMeta: { vite: { optional: true } },
		});
		expect(manifest).toMatchObject({
			name: "@tingbok/plugin-sdk",
			version: "0.0.0",
			private: true,
			bin: { "tingbok-plugin": "./bin/tingbok-plugin.js" },
			files: ["**/*.js", "**/*.d.ts", "**/*.css", "**/*.svelte", "template/**"],
			peerDependencies: { svelte: "^5.0.0" },
			peerDependenciesMeta: { vite: { optional: true } },
		});
	});
});

describe("pruneNotShipped", () => {
	it("removes compiled tests and example components and keeps everything else", () => {
		const root = tree({
			"time/index.js": "",
			"time/index.d.ts": "",
			"time/index.test.js": "",
			"time/index.test.d.ts": "",
			"ui/A.example.svelte": "",
			"ui/A.example.svelte.d.ts": "",
			"ui/A.svelte": "",
		});
		expect(pruneNotShipped(root).sort()).toEqual([
			"time/index.test.d.ts",
			"time/index.test.js",
			"ui/A.example.svelte",
			"ui/A.example.svelte.d.ts",
		]);
		expect(existsSync(join(root, "ui/A.svelte"))).toBe(true);
		expect(existsSync(join(root, "time/index.test.js"))).toBe(false);
	});
});

describe("rewriteDeclarationSpecifiers", () => {
	it("rewrites relative .ts specifiers in declarations and leaves packages alone", () => {
		const root = tree({
			"index.d.ts":
				'export type * from "./plugin/context.ts";\nimport("./a.ts");\nimport type { X } from "valibot";\n',
			"plain.d.ts": "export {};\n",
		});
		expect(rewriteDeclarationSpecifiers(root)).toBe(1);
		const text = readFileSync(join(root, "index.d.ts"), "utf8");
		expect(text).toContain('from "./plugin/context.js"');
		expect(text).toContain('import("./a.js")');
		expect(text).toContain('from "valibot"');
	});
});

describe("buildCatalogue", () => {
	it("compiles the SDK's component texts against the shipped runtime", () => {
		const packageDir = mkdtempSync(join(tmpdir(), "sdk-catalogue-"));
		const written = buildCatalogue(
			packageDir,
			join(import.meta.dirname, "../.."),
		);
		expect(written).toContain(join("m", "ui_close.js"));
		const module = readFileSync(
			join(packageDir, "dist/catalogue/m/ui_close.js"),
			"utf8",
		);
		expect(module).toContain('from "../../i18n/runtime.js"');
	});
});
