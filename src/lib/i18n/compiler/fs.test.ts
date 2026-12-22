import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	formatDiagnostic,
	generateCore,
	readCatalogues,
	writeGenerated,
	readCoreSource,
	readSource,
} from "./fs.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "i18n-fs-"));

describe("readCatalogues", () => {
	it("reads the JSON files of a directory in order and ignores others", () => {
		const dir = scratch();
		writeFileSync(join(dir, "en.json"), "{}");
		writeFileSync(join(dir, "de.json"), '{"a":"A"}');
		writeFileSync(join(dir, "notes.md"), "x");
		expect(readCatalogues(dir)).toEqual([
			{ path: join(dir, "de.json"), locale: "de", text: '{"a":"A"}' },
			{ path: join(dir, "en.json"), locale: "en", text: "{}" },
		]);
	});

	it("returns nothing for a missing directory", () => {
		expect(readCatalogues(join(scratch(), "missing"))).toEqual([]);
	});

	it("also reads the JSON files below a locale folder, at any depth", () => {
		const dir = scratch();
		mkdirSync(join(dir, "de", "admin"), { recursive: true });
		writeFileSync(join(dir, "de.json"), '{"a":"A"}');
		writeFileSync(join(dir, "de", "b.json"), '{"b":"B"}');
		writeFileSync(join(dir, "de", "admin", "c.json"), '{"c":"C"}');
		writeFileSync(join(dir, "de", "notes.md"), "x");
		expect(
			readCatalogues(dir).map(({ path, locale }) => [path, locale]),
		).toEqual([
			[join(dir, "de.json"), "de"],
			[join(dir, "de", "admin", "c.json"), "de"],
			[join(dir, "de", "b.json"), "de"],
		]);
	});
});

describe("readSource", () => {
	it("reads messages and translations, and nothing for a source without them", () => {
		const root = scratch();
		mkdirSync(join(root, "messages"));
		mkdirSync(join(root, "tr"));
		writeFileSync(join(root, "messages", "en.json"), "{}");
		writeFileSync(join(root, "tr", "de.json"), "{}");
		expect(
			readSource(root, { id: 3, messages: "messages", translations: "tr" }),
		).toMatchObject({
			id: 3,
			files: [{ locale: "en" }],
			translations: [{ locale: "de" }],
		});
		expect(readSource(root, { id: 0 })).toEqual({
			id: 0,
			prefix: undefined,
			files: [],
			translations: [],
		});
	});
});

describe("readCoreSource", () => {
	it("reads the host's messages and the SDK's component texts as core", () => {
		const root = scratch();
		mkdirSync(join(root, "messages"));
		mkdirSync(join(root, "packages/plugin-sdk/messages"), { recursive: true });
		writeFileSync(join(root, "messages", "en.json"), "{}");
		writeFileSync(join(root, "packages/plugin-sdk/messages", "en.json"), "{}");
		const core = readCoreSource(root);
		expect(core.id).toBe(0);
		expect(core.files.map((file) => file.path)).toEqual([
			join(root, "messages", "en.json"),
			join(root, "packages/plugin-sdk/messages", "en.json"),
		]);
	});
});

describe("writeGenerated", () => {
	it("writes changed files only and removes stale ones", () => {
		const dir = scratch();
		expect(
			writeGenerated(
				dir,
				new Map([
					["a.js", "A"],
					["m/b.js", "B"],
					["m/c.js", "C"],
				]),
			),
		).toEqual({ written: ["a.js", "m/b.js", "m/c.js"], removed: [] });
		const before = statSync(join(dir, "a.js")).mtimeMs;
		expect(
			writeGenerated(
				dir,
				new Map([
					["a.js", "A"],
					["m/b.js", "B2"],
				]),
			),
		).toEqual({ written: ["m/b.js"], removed: ["m/c.js"] });
		expect(statSync(join(dir, "a.js")).mtimeMs).toBe(before);
		expect(readFileSync(join(dir, "m/b.js"), "utf8")).toBe("B2");
		expect(existsSync(join(dir, "m/c.js"))).toBe(false);
	});
});

describe("writeGenerated into a new directory", () => {
	it("writes nothing for no files", () => {
		expect(writeGenerated(join(scratch(), "new"), new Map())).toEqual({
			written: [],
			removed: [],
		});
	});
});

describe("generateCore", () => {
	it("compiles messages/ into src/lib/i18n/generated", () => {
		const root = scratch();
		mkdirSync(join(root, "messages"));
		writeFileSync(join(root, "messages/en.json"), '{ "hello": "Hello" }');
		const result = generateCore(root);
		expect(result.diagnostics).toEqual([]);
		expect(result.written).toContain("m/hello.js");
		expect(
			readFileSync(join(root, "src/lib/i18n/generated/m/hello.js"), "utf8"),
		).toContain('import { msg } from "../../runtime.ts";');
	});

	it("adds further sources after core", () => {
		const root = scratch();
		mkdirSync(join(root, "messages"));
		mkdirSync(join(root, "extra"));
		writeFileSync(join(root, "messages/en.json"), '{ "hello": "Hello" }');
		writeFileSync(join(root, "extra/fr.json"), '{ "hello": "Bonjour" }');
		const result = generateCore(root, {
			extraSources: [{ id: 1, translations: "extra" }],
		});
		expect(result.bodies.get("hello")).toEqual([
			{ source: 0, locale: "en", code: '"Hello"' },
			{ source: 1, locale: "fr", code: '"Bonjour"' },
		]);
	});

	it("writes nothing when a catalogue has an error", () => {
		const root = scratch();
		mkdirSync(join(root, "messages"));
		writeFileSync(join(root, "messages/en.json"), '{ "hello": "{$x" }');
		const result = generateCore(root);
		expect(result.diagnostics).toHaveLength(1);
		expect(result.written).toEqual([]);
		expect(existsSync(join(root, "src/lib/i18n/generated"))).toBe(false);
		expect(formatDiagnostic(result.diagnostics[0]!, root)).toBe(
			"error: messages/en.json:1 hello: syntax error (missing-syntax) at position 3 of the message",
		);
		expect(
			formatDiagnostic(
				{ level: "warning", file: join(root, "x.json"), message: "m" },
				root,
			),
		).toBe("warning: x.json: m");
	});
});
