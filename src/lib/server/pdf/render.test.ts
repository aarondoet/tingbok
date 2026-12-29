import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { displayOf } from "#lib/editor/preview/display.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { DEFAULT_TEMPLATE } from "./default-template.ts";
import {
	checkTemplate,
	renderExport,
	type AttachmentFile,
	type PdfTemplate,
	type RenderInput,
} from "./render.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const files: Record<string, AttachmentFile> = {
	"pic.png": { mime: "image/png", bytes: PNG, access: "public" },
	"secret.png": { mime: "image/png", bytes: PNG, access: "internal" },
	"doc.pdf": { mime: "application/pdf", bytes: PNG, access: "public" },
};

/** Hooks of a test: block handlers by `lang`, variables for the context. */
type Payload = Record<string, unknown> & { block: string };
type Options = { inner(payload: Payload): Promise<string> };

function hooks(
	blocks: Record<string, string> = {},
	variables?: Record<string, unknown>,
	sections: unknown[] = [],
) {
	return {
		run: async (point: string, payload: Payload, options?: Options) => {
			if (point === "export.pdf.context") {
				return variables ? { ...payload, variables } : payload;
			}
			if (point === "export.pdf.section") return sections;
			return blocks[payload.block] ?? options!.inner(payload);
		},
	} as never;
}

function input(text: string, extra: Partial<RenderInput> = {}): RenderInput {
	return {
		text,
		version: "public",
		protocol: {
			id: "p1",
			title: "Board <1>",
			date: "2026-12-24",
			status: "published",
		},
		type: { id: "t1", name: "Board", shortName: "BRD" },
		template: DEFAULT_TEMPLATE,
		display: displayOf(createSyntaxRegistry([]), {
			locale: "en",
			timeZone: "UTC",
			inApp: false,
		}),
		attachments: { read: async (name) => files[name] },
		hooks: hooks(),
		generatedAt: "2026-12-12 10:00",
		lang: "en",
		...extra,
	};
}

const TEXT =
	"---\ntitle: T\n---\n\nIntro\n\n## One\n\nHello ![a](pic.png) ![s](secret.png) ![x](https://evil/x.png) ![d](doc.pdf)\n\n```internal\n---\ntitle: Pub\n---\nsecret *x*\n```\n\n## Two {internal}\n\nzzz\n\n### Sub\n";

describe("renderExport", () => {
	it("renders the public version with a fixed placeholder and embedded images", async () => {
		const { html, header, footer } = await renderExport(input(TEXT));
		expect(html).toContain("<h2>One</h2>");
		expect(html).toContain("Intro");
		expect(html).toContain("data:image/png;base64,iVBORw==");
		expect(html).toContain('<div class="internal-placeholder">Pub</div>');
		expect(html).toContain('<div class="internal-placeholder">Two</div>');
		expect(html).not.toContain("secret");
		expect(html).not.toContain("zzz");
		expect(html).not.toContain("evil");
		expect(html.match(/missing-image/g)).toHaveLength(3);
		expect(html).toContain("Content-Security-Policy");
		expect(html).toContain("Board &lt;1&gt;");
		expect(html).not.toContain("watermark");
		expect(header).toContain("BRD");
		expect(header).not.toContain("Internal version");
		expect(footer).toContain('<span class="pageNumber"></span>');
	});

	it("gives the placeholder the same size whatever it hides", async () => {
		const small = "## A\n\n```internal\n---\ntitle: P\n---\nx\n```\n";
		const big = small.replace("x", "long ".repeat(500));
		const a = await renderExport(input(small));
		const b = await renderExport(input(big));
		expect(a.html).toBe(b.html);
	});

	it("uses the label for an untitled internal part", async () => {
		const { html } = await renderExport(input("## A\n\n```internal\nx\n```\n"));
		expect(html).toContain("Internal part");
	});

	it("shows internal parts in the internal version and marks them", async () => {
		const { html, header } = await renderExport(
			input(TEXT, { version: "internal" }),
		);
		expect(html).toContain("secret");
		expect(html).toContain("zzz");
		expect(html).toContain('class="internal-part"');
		expect(html).toContain("Internal version, not for distribution");
		expect(header).toContain("Internal version");
		expect(html.match(/data:image\/png/g)).toHaveLength(2);
	});

	it("prints the sections the plugins add after the agenda, and drops what is not a section", async () => {
		const plan = { id: "acme:rooms/plan", title: "Plan <1>", html: "<b>A</b>" };
		const { html } = await renderExport(
			input("## One", {
				hooks: hooks({}, undefined, [
					[plan, { id: "", html: "no name" }, { id: "acme:rooms/x" }],
					"no list",
					[{ id: "acme:rooms/note", html: "<p>Untitled</p>" }],
				]),
			}),
		);
		const printed = html.slice(html.indexOf("<h2>One</h2>"));
		expect(printed).toContain("<h2>Plan &lt;1&gt;</h2>\n<b>A</b>");
		expect(printed).toContain("<p>Untitled</p>");
		expect(printed.match(/<section class="plugin-section">/g)).toHaveLength(2);
		expect(html).not.toContain("no name");
	});

	it("asks for the sections of the version and language it prints", async () => {
		const asked: unknown[] = [];
		await renderExport(
			input("x", {
				version: "internal",
				lang: "de",
				hooks: {
					run: async (point: string, payload: unknown) => {
						if (point !== "export.pdf.section") return payload;
						asked.push(payload);
						return [];
					},
				} as never,
			}),
		);
		expect(asked).toEqual([
			{ protocolId: "p1", typeId: "t1", version: "internal", locale: "de" },
		]);
	});

	it("prints the status of a task before its text", async () => {
		const { html } = await renderExport(input("- [x] Book the room"));
		expect(html).toMatch(
			/<li><span class="task-status"[^>]*>Done<\/span> Book the room<\/li>/,
		);
	});

	it("watermarks protocols that are not published", async () => {
		const draft = await renderExport(
			input("x", {
				protocol: { id: "p", title: "T", date: "d", status: "draft" },
			}),
		);
		expect(draft.html).toContain("DRAFT");
		const running = await renderExport(
			input("x", {
				protocol: { id: "p", title: "T", date: "d", status: "in-progress" },
			}),
		);
		expect(running.html).toContain("IN PROGRESS");
	});

	it("neutralises an XSS corpus", async () => {
		const text = [
			"<script>alert(1)</script>",
			"[x](javascript:alert(1))",
			"<img src=x onerror=alert(1)>",
			"![a](javascript:alert(1))",
			'<a href="x" onclick="alert(1)">y</a>',
			"<iframe src=//evil></iframe>",
		].join("\n\n");
		const { html } = await renderExport(input(text));
		const body = html.slice(html.indexOf("<body>"));
		expect(body).not.toMatch(/<script|onerror|onclick|javascript:|<iframe/i);
	});

	it("renders plugin blocks through the hook, or by default", async () => {
		const text =
			"```note\n---\nk: v\n---\nbody *em*\n```\n\n```raw\n<b>&\n```\n";
		const { html } = await renderExport(
			input(text, {
				parseOptions: {
					blocks: {
						fingerprint: "t",
						find: (name: string) =>
							name === "note"
								? {
										pluginId: "x",
										contribution: {
											lang: "note",
											bare: "markdown",
											body: "markdown",
										},
									}
								: name === "raw"
									? {
											pluginId: "x",
											contribution: { lang: "raw", bare: "text", body: "text" },
										}
									: undefined,
					} as never,
				},
				hooks: hooks({ note: '<p class="n">custom</p>' }),
			}),
		);
		expect(html).toContain('<p class="n">custom</p>');
		expect(html).toContain("&lt;b&gt;&amp;");
	});

	it("renders plugin blocks inside an internal part through the hook too, in the internal version only", async () => {
		const registry = createSyntaxRegistry([
			{
				pluginId: "test:list",
				contribution: {
					lang: "list",
					bare: "yaml",
					nesting: { inside: { allow: ["core/internal"] } },
					schema: v.looseObject({}),
				},
			},
		]);
		const seen: unknown[] = [];
		const extra: Partial<RenderInput> = {
			parseOptions: registry.parseOptions,
			hooks: {
				run: async (point: string, payload: Payload) => {
					if (point === "export.pdf.context") return payload;
					if (point === "export.pdf.section") return [];
					seen.push([payload.block, payload.version, payload.attributes]);
					return "<p>the list</p>";
				},
			} as never,
		};
		const text =
			"## A\n\n````internal\nbefore *em*\n\n```list\nstatus: open\n```\n\nafter ![s](secret.png)\n````\n";
		const { html } = await renderExport(
			input(text, { ...extra, version: "internal" }),
		);
		expect(html).toMatch(
			/<div class="internal-part"><p>before <em>em<\/em><\/p>\s*<p>the list<\/p>\s*<p>after <img[^>]*><\/p><\/div>/,
		);
		expect(seen).toEqual([["list", "internal", { status: "open" }]]);
		const other = await renderExport(input(text, extra));
		expect(other.html).not.toContain("the list");
		expect(seen).toHaveLength(1);
	});

	it("reads a heading with an image or a break as plain text", async () => {
		const template = { ...DEFAULT_TEMPLATE, html: "{{ agenda[0].title }}" };
		const out = await renderExport(
			input("## A ![i](pic.png) B  \nC\n", { template }),
		);
		expect(out.html).toContain("A  B");
	});

	it("ignores the front matter of a block when it is broken", async () => {
		const seen: unknown[] = [];
		const spy = {
			run: async (point: string, payload: Payload, options?: Options) => {
				if (point === "export.pdf.context") return payload;
				if (point === "export.pdf.section") return [];
				seen.push(payload.attributes);
				return options!.inner(payload);
			},
		} as never;
		await renderExport(
			input(
				"```note\n---\nk: [\n---\nbody\n```\n\n![](pic.png) ![](gone.png)\n",
				{
					hooks: spy,
					parseOptions: {
						blocks: {
							fingerprint: "t",
							find: (name: string) =>
								name === "note"
									? {
											pluginId: "x",
											contribution: {
												lang: "note",
												bare: "markdown",
												body: "markdown",
											},
										}
									: undefined,
						} as never,
					},
				},
			),
		);
		expect(seen).toEqual([{}]);
	});

	it("renders a block without handler as Markdown", async () => {
		const { html } = await renderExport(
			input("```note\nbody *em*\n```\n", {
				parseOptions: {
					blocks: {
						fingerprint: "t",
						find: (name: string) =>
							name === "note"
								? {
										pluginId: "x",
										contribution: {
											lang: "note",
											bare: "markdown",
											body: "markdown",
										},
									}
								: undefined,
					} as never,
				},
			}),
		);
		expect(html).toContain("<em>em</em>");
	});

	it("passes variables, agenda and front matter to the template", async () => {
		const template: PdfTemplate = {
			html: "{{ frontmatter.title }}|{{ attendance[0].name }}|{{ agenda.size }}|{{ protocol.id }}|{{ extra }}|{{ intro }}",
			css: "a{}</style>",
			header: "H{{ generated_at }}",
			footer: "F",
		};
		const out = await renderExport(
			input("---\ntitle: T\n---\n\n## A\n\n## B\n", {
				template,
				hooks: hooks(
					{},
					{ attendance: [{ name: "Ann" }], extra: "<b>", protocol: "no" },
				),
			}),
		);
		expect(out.html).toContain("T|Ann|2|p1|&lt;b&gt;|");
		expect(out.html).not.toContain("</style>\n</head>a");
		expect(out.header).toBe("H2026-12-12 10:00");
	});

	it("reads front matter that is not a mapping or broken as empty", async () => {
		const template = { ...DEFAULT_TEMPLATE, html: "{{ frontmatter | json }}" };
		for (const fm of ["- a\n- b", "a: [", "plain"]) {
			const out = await renderExport(
				input(`---\n${fm}\n---\n\nx\n`, { template }),
			);
			expect(out.html).toContain("{}");
		}
		const none = await renderExport(input("x", { template }));
		expect(none.html).toContain("{}");
	});

	it("never reads files from templates", async () => {
		const template = {
			...DEFAULT_TEMPLATE,
			html: "{% include 'etc/passwd' %}",
		};
		await expect(renderExport(input("x", { template }))).rejects.toThrow();
	});

	it("offers the template's assets as data URLs, and none by default", async () => {
		const template = {
			...DEFAULT_TEMPLATE,
			html: "[{{ assets.logo }}][{{ assets.none }}]",
			assets: { logo: "data:image/png;base64,AAAA" },
		};
		const { html } = await renderExport(input("x", { template }));
		expect(html).toContain("[data:image/png;base64,AAAA][]");
		const plain = { ...DEFAULT_TEMPLATE, html: "[{{ assets.logo }}]" };
		expect(
			(await renderExport(input("x", { template: plain }))).html,
		).toContain("[]");
	});

	it("cannot reach the process, the filesystem or the prototype chain", async () => {
		for (const source of [
			"{{ process.env.HOME }}",
			"{{ constructor.constructor }}",
			"{{ protocol.constructor.name }}",
			"{{ '' | constructor }}",
			"{% render '/etc/passwd' %}",
			"{% layout '/etc/passwd' %}",
		]) {
			const template = { ...DEFAULT_TEMPLATE, html: `<<${source}>>` };
			const run = renderExport(input("x", { template }));
			const result = await run.then(
				(out) => out.html,
				() => "error",
			);
			expect(result).not.toMatch(/root:|function|Object/);
		}
	});

	it("renders without network: the page references nothing external", async () => {
		const { html } = await renderExport(input(TEXT, { version: "internal" }));
		expect(html).not.toMatch(/(src|href)="https?:/);
	});
});

describe("fixture corpus", () => {
	const dir = fileURLToPath(
		new URL("../../../../tests/fixtures/protocols/realistic/", import.meta.url),
	);
	for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
		for (const version of ["public", "internal"] as const) {
			it(`${file} (${version})`, async () => {
				const out = await renderExport(
					input(readFileSync(dir + file, "utf8"), { version }),
				);
				await expect(out.html).toMatchFileSnapshot(
					`__snapshots__/${file}.${version}.txt`,
				);
			});
		}
	}
});

describe("checkTemplate", () => {
	it("accepts the default template", () => {
		expect(checkTemplate(DEFAULT_TEMPLATE)).toBeUndefined();
	});

	it("names the part with the first syntax error", () => {
		expect(
			checkTemplate({ ...DEFAULT_TEMPLATE, header: "{% if %}" }),
		).toMatchObject({ part: "header" });
		expect(checkTemplate({ ...DEFAULT_TEMPLATE, html: "{{" })).toMatchObject({
			part: "html",
		});
	});
});
