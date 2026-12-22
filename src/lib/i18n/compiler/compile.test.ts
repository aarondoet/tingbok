import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeBitset } from "../locales.ts";
import { compile, type MessageFile } from "./compile.ts";
import { readCatalogues, writeGenerated } from "./fs.ts";

/** The golden fixture: tests/fixtures/i18n/messages → tests/fixtures/i18n/generated. */
const FIXTURE = join(import.meta.dirname, "../../../../tests/fixtures/i18n");
const OPTIONS = {
	runtimeImport: "../../../../../src/lib/i18n/runtime.ts",
	localesImport: "../../../../src/lib/i18n/locales.ts",
};

const file = (locale: string, catalogue: unknown): MessageFile => ({
	path: `messages/${locale}.json`,
	locale,
	text:
		typeof catalogue === "string"
			? catalogue
			: JSON.stringify(catalogue, null, "\t"),
});
const run = (...files: MessageFile[]) => compile([{ id: 0, files }], OPTIONS);
const problems = (...files: MessageFile[]) =>
	run(...files).diagnostics.map(({ level, key, line, message }) => ({
		level,
		key,
		line,
		message,
	}));

describe("golden output", () => {
	it("matches tests/fixtures/i18n/generated (UPDATE_GOLDEN=1 rewrites it)", () => {
		const result = compile(
			[{ id: 0, files: readCatalogues(join(FIXTURE, "messages")) }],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([]);
		const out = join(FIXTURE, "generated");
		if (process.env.UPDATE_GOLDEN === "1") writeGenerated(out, result.files);
		const onDisk = readdirSync(out, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => relative(out, join(entry.parentPath, entry.name)))
			.sort();
		expect(onDisk).toEqual([...result.files.keys()].sort());
		for (const [path, content] of result.files) {
			expect(content, path).toBe(readFileSync(join(out, path), "utf8"));
		}
	});
});

describe("several files of one locale", () => {
	it("merges them and warns about a key defined twice, keeping the first", () => {
		const first = { ...file("en", { a: "One" }), path: "messages/en/a.json" };
		const second = {
			...file("en", { a: "Two", b: "B" }),
			path: "messages/en/b.json",
		};
		const result = run(first, second);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({
				level: "warning",
				key: "a",
				file: "messages/en/b.json",
				message:
					"the key is already defined in messages/en/a.json, so this definition is ignored",
			}),
		]);
		expect(result.files.get("m/a.js")).toContain('"One"');
		expect(result.files.has("m/b.js")).toBe(true);
	});
});

describe("compile", () => {
	it("stores plain texts as strings and the rest as functions", () => {
		const { files } = run(file("en", { a: "Plain", b: "Hi {$name}" }));
		expect(files.get("m/a.js")).toContain('[0, "en", "Plain"]');
		expect(files.get("m/b.js")).toContain('[0, "en", (c) => {');
		expect(files.get("m/b.js")).toContain("/* @__PURE__ */ msg(");
	});

	it("derives the signature from every locale", () => {
		const { files, diagnostics } = run(
			file("en", { a: "{$n :number} {$who}" }),
			file("de", { a: "{$n} {#b}{$extra}{/b}" }),
		);
		expect(diagnostics).toEqual([]);
		expect(files.get("m/a.d.ts")).toContain(
			"declare const message: Msg<{ extra: string; n: number; who: string }, { b: { options: Record<never, never>; children: true } }>;",
		);
	});

	it("types markup options from their inputs, and quotes names that are not identifiers", () => {
		const { files } = run(
			file("en", {
				a: ".input {$n :number}\n{{{#x a-b=$n c=|lit| d=$s/}{$my-var}}}",
			}),
		);
		expect(files.get("m/a.d.ts")).toContain(
			'Msg<{ "my-var": string; n: number; s: string }, { x: { options: { "a-b": number; c: string; d: string } } }>',
		);
	});

	it("rejects one variable with different functions in different locales", () => {
		const result = run(
			file("en", { a: "{$n :number}" }),
			file("de", { a: "{$n :integer}" }),
		);
		expect(result.diagnostics).toEqual([
			{
				level: "error",
				file: "messages/en.json",
				key: "a",
				message: "$n is annotated with :number in en but with :integer in de",
			},
		]);
		expect(result.files.has("m/a.js")).toBe(false);
	});

	it("names file, key, line and position of a syntax error", () => {
		expect(
			problems(file("en", '{\n\t"ok": "x",\n\t"bad": "Hello {$name"\n}')),
		).toEqual([
			{
				level: "error",
				key: "bad",
				line: 3,
				message: "syntax error (missing-syntax) at position 12 of the message",
			},
		]);
	});

	it("reports invalid messages, keys and values", () => {
		expect(
			problems(
				file("en", {
					"Bad-Key": "x",
					n: 5,
					o: { description: "no message" },
					u: "{$x :money}",
				}),
			),
		).toEqual([
			{
				level: "error",
				key: "Bad-Key",
				line: 2,
				message:
					"a key must be snake case (a-z, 0-9, _), starting with a letter",
			},
			{
				level: "error",
				key: "n",
				line: 3,
				message: 'a value must be a message string or { "message": "…" }',
			},
			{
				level: "error",
				key: "o",
				line: 4,
				message: 'a value must be a message string or { "message": "…" }',
			},
			{
				level: "error",
				key: "u",
				line: 7,
				message: "unknown function :money",
			},
		]);
	});

	it("reserves the key index", () => {
		expect(problems(file("en", { index: "x" }))[0]!.message).toBe(
			'"index" is reserved for the generated index module',
		);
	});

	it("reports a key it cannot find in the file without a line", () => {
		expect(problems(file("en", '{ "\\u0041": "x" }'))).toEqual([
			{
				level: "error",
				key: "A",
				line: undefined,
				message:
					"a key must be snake case (a-z, 0-9, _), starting with a letter",
			},
		]);
	});

	it("reports broken files and non-canonical file names", () => {
		expect(
			problems(
				file("en-us", {}),
				file("x y", {}),
				file("de", "{ nope"),
				file("fr", "[]"),
				file("it", "null"),
			).map(({ message }) => message),
		).toEqual([
			'the file name must be the canonical locale "en-US"',
			'"x y" is not a valid locale',
			expect.stringMatching(/^invalid JSON: /),
			"a catalogue must be a JSON object",
			"a catalogue must be a JSON object",
		]);
	});

	it("writes server metadata: locales, keys, owners and definitions per source and locale", () => {
		const { files } = compile(
			[
				{
					id: 0,
					files: [file("en", { a: "A", b: "B" }), file("de", { a: "A" })],
				},
				{ id: 4, files: [file("ja", { c: "C" })] },
			],
			OPTIONS,
		);
		const meta = JSON.parse(
			files
				.get("meta.js")!
				.split("export const meta = ")[1]!
				.replace(/;\n$/, ""),
		);
		expect(meta).toMatchObject({
			locales: ["de", "en", "ja"],
			keys: ["a", "b", "c"],
			owners: [0, 0, 4],
		});
		expect([...decodeBitset(meta.defined[0].en)]).toEqual([0, 1]);
		expect([...decodeBitset(meta.defined[0].de)]).toEqual([0]);
		expect([...decodeBitset(meta.defined[4].ja)]).toEqual([2]);
		expect(files.get("meta.d.ts")).toContain("I18nMeta");
	});

	it("orders definitions by locale, then source; the owner stays the first source", () => {
		const { files } = compile(
			[
				{ id: 0, files: [file("en", { a: "Core" })] },
				{
					id: 4,
					files: [],
					translations: [file("de", { a: "DE" }), file("en", { a: "Plugin" })],
				},
			],
			OPTIONS,
		);
		expect(files.get("m/a.js")).toContain(
			'\t[4, "de", "DE"],\n\t[0, "en", "Core"],\n\t[4, "en", "Plugin"],',
		);
		expect(files.get("meta.js")).toMatch(/"owners": \[\s*0\s*\]/);
	});

	it("returns each key's compiled definitions", () => {
		const { bodies } = run(
			file("en", { a: "A", b: "Hi {$x}" }),
			file("de", { a: "A2" }),
		);
		expect(bodies.get("a")).toEqual([
			{ source: 0, locale: "de", code: '"A2"' },
			{ source: 0, locale: "en", code: '"A"' },
		]);
		expect(bodies.get("b")![0]!.code).toMatch(/^\(c\) => \{/);
	});

	describe("documentation comment", () => {
		const doc = (sources: Parameters<typeof compile>[0]) =>
			compile(sources, OPTIONS)
				.files.get("m/a.d.ts")!
				.split("\n\n")[1]!
				.split("declare const")[0];

		it("uses the description in en, else the first locale that has one", () => {
			expect(
				doc([
					{
						id: 0,
						files: [
							file("de", { a: { message: "A", description: "Deutsch" } }),
							file("en", { a: { message: "A", description: " English " } }),
						],
					},
				]),
			).toBe("/**\n * English\n */\n");
			expect(
				doc([
					{
						id: 0,
						files: [
							file("de", { a: { message: "A", description: "Deutsch" } }),
							file("en", { a: "A" }),
							file("fr", { a: { message: "A", description: "Français" } }),
						],
					},
				]),
			).toBe("/**\n * Deutsch\n */\n");
		});

		it("falls back to the message text in en, else in the first locale", () => {
			expect(
				doc([
					{
						id: 0,
						files: [
							file("de", { a: "Hallo" }),
							file("en", { a: { message: "Hello", description: "  " } }),
						],
					},
				]),
			).toBe("/**\n * ```\n * Hello\n * ```\n */\n");
			expect(
				doc([
					{
						id: 0,
						files: [
							file("fr", { a: "Bonjour" }),
							file("de", { a: { message: "Hallo", description: 5 } }),
						],
					},
				]),
			).toBe("/**\n * ```\n * Hallo\n * ```\n */\n");
		});

		it("ignores descriptions and texts of sources that do not own the key", () => {
			expect(
				doc([
					{ id: 0, files: [file("de", { a: "Kern" })] },
					{
						id: 4,
						files: [
							file("en", { a: { message: "Core", description: "Plugin" } }),
						],
					},
				]),
			).toBe("/**\n * ```\n * Kern\n * ```\n */\n");
		});

		it("keeps line breaks and escapes the end of the comment", () => {
			expect(
				doc([
					{
						id: 0,
						files: [
							file("en", {
								a: { message: "A", description: "First */ line\n\nThird" },
							}),
						],
					},
				]),
			).toBe("/**\n * First *\\/ line\n *\n * Third\n */\n");
			expect(
				doc([
					{
						id: 0,
						files: [
							file("en", {
								a: ".input {$n :integer}\n.match $n\none {{1 */}}\n* {{{$n}}}",
							}),
						],
					},
				]),
			).toBe(
				"/**\n * ```\n * .input {$n :integer}\n * .match $n\n * one {{1 *\\/}}\n * * {{{$n}}}\n * ```\n */\n",
			);
		});
	});

	it("re-exports every key from the m namespace", () => {
		const { files } = run(file("en", { b: "B", a: "A" }));
		expect(files.get("m/index.js")).toContain(
			'export { default as a } from "./a.js";\nexport { default as b } from "./b.js";',
		);
		expect(files.get("messages.js")).toContain(
			'export * as m from "./m/index.js";',
		);
	});
});

describe("plugin sources and translations", () => {
	const plugin = (
		files: MessageFile[],
		translations: MessageFile[] = [],
		id = 1,
	) => ({ id, prefix: "plugin_x_y_", files, translations });

	it("prefixes the own keys of a source and records the source as owner", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "Core" })] },
				plugin([file("en", { title: "Plugin" })]),
			],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([]);
		expect(result.files.has("m/plugin_x_y_title.js")).toBe(true);
		expect(result.files.get("meta.js")).toContain('"plugin_x_y_title"');
		expect(result.files.get("meta.js")).toMatch(/"owners": \[\s*0,\s*1\s*\]/);
	});

	it("rejects a key that two sources define as their own", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "Core" })] },
				{ id: 1, files: [file("en", { a: "Other" })] },
			],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({
				level: "error",
				key: "a",
				message: "the key is already defined by source 0",
			}),
		]);
	});

	it("rejects a prefixed key that is not snake case or is index", () => {
		const bad = compile([plugin([file("en", { Bad: "x" })])], OPTIONS);
		expect(bad.diagnostics[0]!.message).toMatch(/snake case/);
		const reserved = compile(
			[{ id: 0, prefix: "", files: [file("en", { index: "x" })] }],
			OPTIONS,
		);
		expect(reserved.diagnostics[0]!.message).toMatch(/reserved/);
	});

	it("adds a translation of a key another source owns", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "Hi {$name}" })] },
				{
					id: 2,
					files: [],
					translations: [file("fr", { a: "Salut {$name}" })],
				},
			],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([]);
		expect(result.bodies.get("a")).toEqual([
			{ source: 0, locale: "en", code: expect.any(String) },
			{ source: 2, locale: "fr", code: expect.any(String) },
		]);
		expect(result.locales.get("a")).toEqual(new Set(["en", "fr"]));
		const meta = result.files.get("meta.js")!;
		expect(meta).toContain('"locales": [\n\t\t"en",\n\t\t"fr"\n\t]');
	});

	it("accepts a translation that uses fewer inputs and tags than the owner", () => {
		const result = compile(
			[
				{
					id: 0,
					files: [
						file("en", {
							a: "Read {#link href=$url}the docs{/link} for {$n :integer}",
						}),
					],
				},
				{
					id: 2,
					files: [],
					translations: [
						file("de", {
							a: "Lies {#link href=$url}es{/link} {$n :integer}",
						}),
					],
				},
			],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([]);
		expect(result.locales.get("a")).toEqual(new Set(["en", "de"]));
	});

	it("drops a translation of a key that no source defines, with a warning", () => {
		const result = compile(
			[
				{
					id: 2,
					files: [],
					translations: [file("fr", { nowhere: "Nulle part" })],
				},
			],
			OPTIONS,
		);
		expect(result.locales.has("nowhere")).toBe(false);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({
				level: "warning",
				key: "nowhere",
				message: "no source defines this key, so the translation is dropped",
			}),
		]);
	});

	it("drops a translation that uses an input the owner does not have", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "Plain" })] },
				{ id: 2, files: [], translations: [file("de", { a: "Mit {$x}" })] },
			],
			OPTIONS,
		);
		expect(result.locales.get("a")).toEqual(new Set(["en"]));
		expect(result.diagnostics).toEqual([
			expect.objectContaining({
				level: "warning",
				message:
					"the translation is dropped: it uses $x, which the message does not have",
			}),
		]);
	});

	it("drops a translation that annotates an input with another function", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "{$n :integer}" })] },
				{ id: 2, files: [], translations: [file("de", { a: "{$n :string}" })] },
			],
			OPTIONS,
		);
		expect(result.locales.get("a")).toEqual(new Set(["en"]));
		expect(result.diagnostics[0]!.message).toBe(
			"the translation is dropped: $n is annotated with :string, the message uses :integer",
		);
	});

	it("reads an unannotated owner input as string in the annotation check", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "{$n}" })] },
				{
					id: 2,
					files: [],
					translations: [file("de", { a: "{$n :integer}" })],
				},
			],
			OPTIONS,
		);
		expect(result.diagnostics[0]!.message).toBe(
			"the translation is dropped: $n is annotated with :integer, the message uses :string",
		);
	});

	it("drops a translation that uses a markup tag the owner does not have", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "Read {#link href=$u}it{/link}" })] },
				{
					id: 2,
					files: [],
					translations: [file("de", { a: "Lies {#button}es{/button}" })],
				},
			],
			OPTIONS,
		);
		expect(result.locales.get("a")).toEqual(new Set(["en"]));
		expect(result.diagnostics[0]!.message).toBe(
			"the translation is dropped: it uses the markup {#button}, which the message does not have",
		);
	});

	it("keeps translations out of a key whose owner has conflicting annotations", () => {
		const result = compile(
			[
				{
					id: 0,
					files: [
						file("en", { a: "{$n :integer}" }),
						file("de", { a: "{$n :number}" }),
					],
				},
				{
					id: 2,
					files: [],
					translations: [file("fr", { a: "{$n :integer}" })],
				},
			],
			OPTIONS,
		);
		expect(result.locales.has("a")).toBe(false);
		expect(result.diagnostics.map((d) => d.level)).toEqual(["error"]);
	});

	it("reports a translation file with a non-canonical locale and skips it", () => {
		const result = compile(
			[
				{ id: 0, files: [file("en", { a: "A" })] },
				{ id: 2, files: [], translations: [file("EN-us", { a: "B" })] },
			],
			OPTIONS,
		);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({ level: "error", file: "messages/EN-us.json" }),
		]);
		expect(result.bodies.get("a")).toHaveLength(1);
	});
});
