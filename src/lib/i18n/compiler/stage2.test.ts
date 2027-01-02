import { parseAst } from "vite";
import { describe, expect, it } from "vitest";
import { msg, type Body } from "../runtime.ts";
import type { CompiledDefinition } from "./compile.ts";
import {
	definitionRefs,
	loaderCall,
	messageImportEdits,
	messageKeyOf,
	metadataModule,
	sidecars,
} from "./stage2.ts";

const bodies = new Map<string, CompiledDefinition[]>([
	[
		"hello",
		[
			{ source: 0, locale: "de", code: '"Hallo"' },
			{ source: 0, locale: "en", code: '"Hello"' },
			{ source: 1, locale: "fr", code: '"Bonjour"' },
		],
	],
	[
		"bye",
		[
			{
				source: 0,
				locale: "en",
				code: '(c) => {\n\t\treturn ["Bye ", c.f(c.e(c.v("n")))];\n\t}',
			},
		],
	],
]);

describe("messageKeyOf", () => {
	it("recognises generated message modules", () => {
		expect(messageKeyOf("/app/gen/m/hello.js", "/app/gen")).toBe("hello");
		expect(messageKeyOf("/app/gen/m/hello.js", "/app/gen/")).toBe("hello");
		expect(messageKeyOf("/app/gen/m/index.js", "/app/gen")).toBe("index");
		expect(messageKeyOf("/app/gen/m/hello.d.ts", "/app/gen")).toBeUndefined();
		expect(messageKeyOf("/app/gen/messages.js", "/app/gen")).toBeUndefined();
		expect(messageKeyOf("/app/gen/m/Bad-Name.js", "/app/gen")).toBeUndefined();
	});
});

describe("metadataModule", () => {
	it("keeps only where each definition lives", () => {
		const code = metadataModule("hello", bodies.get("hello")!, "/rt.ts");
		expect(code).toBe(
			'import { msg } from "/rt.ts";\nexport default /* @__PURE__ */ msg("hello", [[0,"de"],[0,"en"],[1,"fr"]]);\n',
		);
		expect(code).not.toContain("Hallo");
	});
});

describe("sidecars", () => {
	const files = sidecars(
		["hello", "bye", "missing"],
		bodies,
		"_app/immutable/i18n",
	);

	it("emits one content-hashed file per locale holding only that locale", () => {
		expect(files.map((f) => f.locale)).toEqual(["de", "en", "fr"]);
		const en = files.find((f) => f.locale === "en")!;
		expect(en.fileName).toMatch(
			/^_app\/immutable\/i18n\/[0-9a-f]{12}\.en\.js$/,
		);
		expect(en.source).toContain('"Hello"');
		expect(en.source).not.toContain("Hallo");
		expect(files.find((f) => f.locale === "fr")!.source).toBe(
			'export default {\n\t"hello": [[1, "Bonjour"]]\n};\n',
		);
	});

	it("produces modules the runtime can register", async () => {
		const en = files.find((f) => f.locale === "en")!.source;
		const module = (await import(
			`data:text/javascript,${encodeURIComponent(en)}`
		)) as { default: Record<string, [number, Body][]> };
		const { registerMessages } = await import("../runtime.ts");
		registerMessages("en", module.default);
		const bye = msg<{ n: string }>("bye", [[0, "en"]]);
		expect(bye({ n: "Anna" }, { locale: "en" })).toBe("Bye Anna");
	});

	it("changes the file name when the content changes", () => {
		const other = sidecars(["hello"], bodies, "i18n");
		expect(other.find((f) => f.locale === "en")!.fileName).not.toBe(
			files
				.find((f) => f.locale === "en")!
				.fileName.replace("_app/immutable/", ""),
		);
	});
});

describe("definitionRefs and loaderCall", () => {
	it("names a place that several messages share once", () => {
		const call = loaderCall(
			{ en: "x" },
			{ a: [[0, "en"]], b: [[0, "en"]], c: [[1, "en"]] },
		);
		expect(call).toContain('}, [[[0,"en"]],[[1,"en"]]]);');
	});

	it("describe the chunk's keys and load its files relative to the chunk", () => {
		const refs = definitionRefs(["hello", "missing"], bodies);
		expect(refs).toEqual({
			hello: [
				[0, "de"],
				[0, "en"],
				[1, "fr"],
			],
			missing: [],
		});
		expect(loaderCall({ en: "../i18n/x.en.js" }, refs)).toBe(
			'\nawait globalThis[Symbol.for("tingbok.i18n.loadMessages")]({ "en": new URL("../i18n/x.en.js", import.meta.url).href }, [[[0,"de"],[0,"en"],[1,"fr"]],[]]);\n',
		);
	});
});

describe("messageImportEdits", () => {
	const modulesOf = (source: string) => {
		if (source.endsWith("i18n/generated/messages.js"))
			return (key: string) => `/gen/m/${key}.js`;
		if (source === "./i18n.gen.js")
			return (key: string) => `/gen/m/plugin_acme_box_${key}.js`;
		return undefined;
	};
	const apply = (code: string) => {
		const edits = messageImportEdits(parseAst(code), modulesOf);
		let out = code;
		for (const { start, end, text } of [...edits].sort(
			(a, b) => b.start - a.start,
		)) {
			out = out.slice(0, start) + text + out.slice(end);
		}
		return out;
	};

	it("imports each used message directly", () => {
		expect(
			apply(
				'import { m } from "#lib/i18n/generated/messages.js";\nexport const a = () => m.title() + m.hint.parts().length + obj.m;',
			),
		).toBe(
			'import __i18n_hint from "/gen/m/hint.js";\nimport __i18n_title from "/gen/m/title.js";\nexport const a = () => __i18n_title() + __i18n_hint.parts().length + obj.m;',
		);
	});

	it("follows a renamed import", () => {
		expect(
			apply(
				'import { m as t } from "../i18n/generated/messages.js";\nt.save();',
			),
		).toBe('import __i18n_save from "/gen/m/save.js";\n__i18n_save();');
	});

	it("imports the messages of a plugin from the modules of its own keys", () => {
		expect(
			apply('import { m } from "./i18n.gen.js";\nexport const a = m.title;'),
		).toBe(
			'import __i18n_title from "/gen/m/plugin_acme_box_title.js";\nexport const a = __i18n_title;',
		);
	});

	it("leaves modules alone that use m any other way or import nothing from it", () => {
		for (const code of [
			'import { m } from "#lib/i18n/generated/messages.js";\nconst all = m;',
			'import { m } from "#lib/i18n/generated/messages.js";\nconst x = m["title"]();',
			'import { m } from "#lib/i18n/generated/messages.js";\nfunction f(m) { return m.x; }',
			'import * as all from "#lib/i18n/generated/messages.js";\nall.m.title();',
			'import { m } from "./elsewhere.js";\nm.title();',
			'import { m, other } from "#lib/i18n/generated/messages.js";\nm.title();',
			"export const nothing = 1;",
		]) {
			expect(apply(code)).toBe(code);
		}
	});
});
