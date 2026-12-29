/*
 * The HTML of a protocol export (SPEC 10.5, first half of the pipeline): the text of one version
 * (`public` or `internal`) becomes sanitised HTML, which the Liquid template turns into the page that
 * Chromium prints. Starting Chromium and storing the file are P7-2 and P7-4.
 *
 * - The public version is `redactInternal` of the text, so no internal text is ever parsed here; its
 *   placeholders render as a box of fixed size that shows the public title only. The internal version
 *   marks the internal parts.
 * - Block types of plugins render through the `export.pdf.block` hook; without a handler their body
 *   renders as Markdown (or as preformatted text). The `export.pdf.context` hook adds template variables.
 * - Everything from the text goes through `rehype-sanitize` (raw HTML is dropped by the Markdown
 *   conversion already). Images render from the protocol's attachments only, as `data:` URLs, so the
 *   page needs no network; any other image becomes its alternative text. The page carries a content
 *   security policy that allows nothing else.
 * - Templates are Liquid; values print escaped unless a template marks them `raw`. Rendering is limited
 *   in time and memory, because an administrator writes the template.
 * - Plugins add sections through the `export.pdf.section` hook; templates print them as `sections`. Like the
 *   blocks, their HTML comes from an enabled plugin's server code and runs under the page's security policy.
 *
 * Pure apart from the injected `hooks` and `attachments`; no `Date`, no clock (the caller passes
 * `generatedAt`).
 */
import type { Element as HastElement, Root as HastRoot } from "hast";
import type { Root, RootContent } from "mdast";
import { Liquid } from "liquidjs";
import * as v from "valibot";
import type { PdfSection } from "@tingbok/plugin-sdk";
import { parse as parseYaml } from "yaml";
import {
	bodyOf,
	htmlOfNodes,
	isBlock,
	nodesOf,
	type BlockNode,
} from "#lib/editor/preview/render.ts";
import type { Display } from "#lib/editor/preview/display.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { redactInternal } from "#lib/syntax/access.ts";
import { INTERNAL_LANG } from "#lib/syntax/internal.ts";
import { EMBEDDABLE_IMAGE_TYPES, readSource } from "#lib/syntax/images.ts";
import { parse, type ParseOptions } from "#lib/syntax/parse.ts";
import { runBefore, type CoreHooks } from "../hook-points.ts";

/** The version of a protocol an export shows. */
export type ExportVersion = "public" | "internal";

/** The four texts of a template (SPEC 10.5): the page body, its CSS, and Chromium's header and footer. */
export interface PdfTemplate {
	readonly html: string;
	readonly css: string;
	readonly header: string;
	readonly footer: string;
	/** The template's assets by name, as `data:` URLs (`{{ assets.logo }}`); none when missing. */
	readonly assets?: Readonly<Record<string, string>>;
}

/** An attachment as the renderer reads it. */
export interface AttachmentFile {
	readonly mime: string;
	readonly bytes: Uint8Array;
	readonly access: "public" | "internal";
}

/** What the renderer takes of the attachments: a file by its lower-cased name. */
export interface AttachmentSource {
	read(name: string): Promise<AttachmentFile | undefined>;
}

export interface RenderInput {
	/** The full text, internal parts included; the renderer redacts it for the public version. */
	readonly text: string;
	readonly version: ExportVersion;
	readonly protocol: {
		readonly id: string;
		readonly title: string;
		/** The date or date and time, as text (`2026-12-24`). */
		readonly date: string;
		readonly status:
			"planned" | "in-progress" | "draft" | "publishing" | "published";
	};
	readonly type: {
		readonly id: string;
		readonly name: string;
		readonly shortName: string;
	};
	readonly template: PdfTemplate;
	/** The syntax registry's parser options, so plugin blocks parse as they do in the editors. */
	readonly parseOptions?: ParseOptions;
	/** Prepares the text for its reader: transforms, references and task statuses (`displayOf`). */
	readonly display: Display;
	readonly attachments: AttachmentSource;
	readonly hooks: CoreHooks;
	/** When the export was made, as text in the resolved zone (the caller formats it). */
	readonly generatedAt: string;
	readonly lang: string;
}

export interface RenderedExport {
	/** The complete document Chromium prints. */
	readonly html: string;
	/** Chromium's `headerTemplate` and `footerTemplate`. */
	readonly header: string;
	readonly footer: string;
}

/** An item of the agenda: a level-2 section with its rendered HTML (without the heading). */
interface AgendaItem {
	title: string;
	html: string;
}

/** Only embedded images and inline styles: no script, no network. */
const CONTENT_SECURITY_POLICY =
	"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'";

const liquid = new Liquid({
	outputEscape: "escape",
	strictFilters: true,
	// Templates live in memory (and in the database): `include` and `render` read no files.
	templates: {},
	renderLimit: 5000,
	memoryLimit: 64 * 1024 * 1024,
	parseLimit: 1024 * 1024,
});

/** The text of a node as plain text. */
function plainText(node: { value?: string; children?: unknown[] }): string {
	if (typeof node.value === "string") return node.value;
	return ((node.children ?? []) as unknown[])
		.map((c) => plainText(c as never))
		.join("");
}

function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

/** The front matter of the protocol as data; `{}` when it is missing or not a mapping. */
function frontMatterOf(tree: Root): Record<string, unknown> {
	const node = tree.children.find((c) => c.type === "yaml");
	if (node === undefined) return {};
	try {
		const data: unknown = parseYaml((node as { value: string }).value);
		return typeof data === "object" && data !== null && !Array.isArray(data)
			? (data as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/** The `data:` URL of an attachment image the reader may see; `undefined` when it may not be shown. */
async function imageUrl(
	name: string,
	version: ExportVersion,
	attachments: AttachmentSource,
): Promise<string | undefined> {
	const file = await attachments.read(name);
	if (file === undefined) return undefined;
	if (!EMBEDDABLE_IMAGE_TYPES.includes(file.mime)) return undefined;
	if (file.access === "internal" && version === "public") return undefined;
	return `data:${file.mime};base64,${Buffer.from(file.bytes).toString("base64")}`;
}

/** Replaces every `img` of a sanitised tree: an attachment becomes a `data:` URL, anything else its alternative text. */
async function embedImages(
	nodes: HastRoot["children"],
	version: ExportVersion,
	attachments: AttachmentSource,
): Promise<void> {
	const images: { parent: HastElement | HastRoot; element: HastElement }[] = [];
	const collect = (parent: HastElement | HastRoot): void => {
		for (const child of parent.children) {
			if (child.type !== "element") continue;
			if (child.tagName === "img") images.push({ parent, element: child });
			else collect(child);
		}
	};
	collect({ type: "root", children: nodes });
	for (const { parent, element } of images) {
		const src = String(element.properties.src ?? "");
		const reading = readSource(src);
		const url =
			reading.kind === "attachment"
				? await imageUrl(reading.name, version, attachments)
				: undefined;
		if (url !== undefined) {
			element.properties = { ...element.properties, src: url };
			continue;
		}
		const alt = [element.properties.alt].join("");
		const index = parent.children.indexOf(element);
		parent.children[index] = {
			type: "element",
			tagName: "span",
			properties: { className: ["missing-image"] },
			children: [{ type: "text", value: alt }],
		};
	}
}

/** The HTML of mdast nodes: sanitised, with the images embedded. */
async function htmlOf(
	nodes: readonly RootContent[],
	version: ExportVersion,
	attachments: AttachmentSource,
): Promise<string> {
	const hast = nodes.flatMap((node) => nodesOf(node));
	await embedImages(hast, version, attachments);
	return htmlOfNodes(hast);
}

/** The placeholder of an internal part: one box whose size does not depend on what it hides. */
function placeholder(title: unknown, locale: string): string {
	const text =
		typeof title === "string" && title !== ""
			? title
			: m.pdf_internal_part({}, { locale });
	return `<div class="internal-placeholder">${escapeHtml(text)}</div>`;
}

/** Renders the Markdown body of a block, or its text when the block type has no Markdown body. */
async function blockBody(
	block: BlockNode,
	text: string,
	version: ExportVersion,
	attachments: AttachmentSource,
): Promise<string> {
	const children = (block as { children?: RootContent[] }).children;
	if (children !== undefined && children.length > 0) {
		return htmlOf(children, version, attachments);
	}
	return `<pre>${escapeHtml(bodyOf(block, text))}</pre>`;
}

/** Chromium's page counters inside the footer message. */
function pageNumberHtml(locale: string): string {
	return m.pdf_page_number(
		{
			page: '<span class="pageNumber"></span>',
			total: '<span class="totalPages"></span>',
		},
		{ locale },
	);
}

/** The watermark of a protocol that is not published: its status, or none. */
function watermarkOf(
	status: RenderInput["protocol"]["status"],
	locale: string,
): string | undefined {
	if (status === "in-progress")
		return m.pdf_watermark_in_progress({}, { locale });
	if (status === "draft") return m.pdf_watermark_draft({}, { locale });
	return undefined;
}

/**
 * The first syntax error of the four texts of a template, as a message per part; `undefined` when all
 * four parse. The CSS is not Liquid and is not checked.
 */
export function checkTemplate(
	template: Pick<PdfTemplate, "html" | "header" | "footer">,
): { part: "html" | "header" | "footer"; message: string } | undefined {
	for (const part of ["html", "header", "footer"] as const) {
		try {
			liquid.parse(template[part]);
		} catch (error) {
			return { part, message: (error as Error).message };
		}
	}
	return undefined;
}

/** What a plugin may answer as a section; anything else is dropped. */
const section = v.object({
	id: v.pipe(v.string(), v.minLength(1)),
	title: v.optional(v.string()),
	html: v.string(),
});

/** The sections the plugins add, in the order of their answers. */
async function sectionsOf({
	hooks,
	protocol,
	type,
	version,
	lang,
}: RenderInput): Promise<PdfSection[]> {
	const answers = (await hooks.run("export.pdf.section", {
		protocolId: protocol.id,
		typeId: type.id,
		version,
		locale: lang,
	})) as unknown as unknown[];
	return answers.flat().flatMap((answer) => {
		const parsed = v.safeParse(section, answer);
		return parsed.success ? [parsed.output] : [];
	});
}

/** Renders the Liquid text of a template part with the variables. */
function fill(
	source: string,
	variables: Record<string, unknown>,
): Promise<string> {
	return liquid.parseAndRender(source, variables) as Promise<string>;
}

/**
 * The page of a plugin's extra export (`export.publish.extra`): the plugin's HTML body in the template's
 * CSS, under the same content security policy as every export (no script, no network). The HTML comes
 * from an enabled plugin's server code, not from a reader.
 */
export function extraExportPage(
	body: string,
	template: Pick<PdfTemplate, "css">,
	lang: string,
	title: string,
): RenderedExport {
	const html = `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<title>${escapeHtml(title)}</title>
<style>${template.css.replaceAll("</style", "<\\/style")}</style>
</head>
<body>
${body}
</body>
</html>
`;
	return { html, header: "<span></span>", footer: "<span></span>" };
}

/** Renders an export: the document for Chromium and its header and footer. */
export async function renderExport(
	input: RenderInput,
): Promise<RenderedExport> {
	const { version, protocol, type, attachments, hooks } = input;
	const options = input.parseOptions ?? {};
	const text =
		version === "public"
			? redactInternal(input.text, parse(input.text, options))
			: input.text;
	const tree = input.display(parse(text, options));

	const blockHtml = async (node: RootContent & BlockNode): Promise<string> => {
		const block = node as unknown as BlockNode;
		const attributes =
			block.frontMatter.error === undefined ? block.frontMatter.data : {};
		if (block.lang === INTERNAL_LANG) {
			if ((node as { access?: string }).access !== "internal") {
				return placeholder(
					(attributes as { title?: unknown }).title,
					input.lang,
				);
			}
			// Its blocks are those of plugins too, as on the page.
			const parts: string[] = [];
			for (const child of (block as { children?: RootContent[] }).children!) {
				parts.push(
					isBlock(child)
						? await blockHtml(child)
						: await htmlOf([child], version, attachments),
				);
			}
			return `<div class="internal-part">${parts.join("\n")}</div>`;
		}
		return (await hooks.run(
			"export.pdf.block",
			{
				protocolId: protocol.id,
				typeId: type.id,
				block: block.lang,
				attributes,
				body: bodyOf(block, text),
				version,
			},
			{ inner: () => blockBody(block, text, version, attachments) },
		)) as unknown as string;
	};

	const intro: string[] = [];
	const agenda: AgendaItem[] = [];
	const body: string[] = [];
	for (const node of tree.children) {
		if (node.type === "yaml") continue;
		let html: string;
		if (isBlock(node)) html = await blockHtml(node);
		else {
			html = await htmlOf([node], version, attachments);
			if (
				version === "internal" &&
				(node as { access?: string }).access === "internal"
			) {
				html = `<div class="internal-part">${html}</div>`;
			}
		}
		body.push(html);
		if (node.type === "heading" && node.depth === 2) {
			agenda.push({ title: plainText(node as never), html: "" });
		} else if (agenda.length > 0) {
			agenda[agenda.length - 1]!.html += `${html}\n`;
		} else {
			intro.push(html);
		}
	}

	const context = await runBefore(hooks, "export.pdf.context", {
		protocolId: protocol.id,
		typeId: type.id,
		version,
		variables: {} as Record<string, unknown>,
	});
	const sections = await sectionsOf(input);
	const watermark = watermarkOf(protocol.status, input.lang);
	const variables: Record<string, unknown> = {
		attendance: [],
		...context.variables,
		protocol: {
			id: protocol.id,
			title: protocol.title,
			date: protocol.date,
			status: protocol.status,
		},
		type: { id: type.id, name: type.name, short_name: type.shortName },
		access: version,
		frontmatter: frontMatterOf(tree),
		intro: intro.join("\n"),
		agenda,
		body: body.join("\n"),
		sections,
		generated_at: input.generatedAt,
		assets: input.template.assets ?? {},
		watermark,
		labels: {
			internal_notice: m.pdf_internal_notice({}, { locale: input.lang }),
			page_number: pageNumberHtml(input.lang),
		},
	};
	const [content, header, footer] = await Promise.all([
		fill(input.template.html, variables),
		fill(input.template.header, variables),
		fill(input.template.footer, variables),
	]);
	const html = `<!doctype html>
<html lang="${escapeHtml(input.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<title>${escapeHtml(protocol.title)}</title>
<style>${input.template.css.replaceAll("</style", "<\\/style")}</style>
</head>
<body>
${content}
</body>
</html>
`;
	return { html, header, footer };
}
