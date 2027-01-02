/*
 * Images and attachments: an image's source must name an attachment of the protocol.
 * This module reads a source, reads the `<img>` tags of raw HTML, and finds the images of a tree
 * that break the rule: an external source (`core/external-image`), and a source that names an
 * unknown attachment, a file that is not an embeddable image or an internal attachment in public
 * text (`core/image-attachment`). The alternative-text check is `missingAlt`, run by the lint
 * engine per block.
 *
 * Markdown images (`![alt](src)`), reference-style images (through their definition) and raw HTML
 * `<img src>` are all checked. An image whose access is not known is taken as public (fail closed).
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Root } from "mdast";
import type { Access } from "./internal.ts";
import { isSuppressionNode, type Loose } from "./suppression-comment.ts";

/** The raster image types an image may embed. SVG is not embeddable in v1. */
export const EMBEDDABLE_IMAGE_TYPES: readonly string[] = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
];

/** An attachment of the protocol, as the lint needs it: its name, its access and its media type. */
export interface AttachmentEntry {
	readonly name: string;
	readonly access: Access;
	readonly mime: string;
}

/** Where an image source points: at an attachment (its name, lower-cased), or somewhere else. */
export type SourceReading =
	| { readonly kind: "external" }
	| { readonly kind: "attachment"; readonly name: string };

/** One `<img>` tag of raw HTML: its source and alternative text, when the tag has them. */
export interface RawImage {
	readonly src?: string;
	readonly alt?: string;
}

/** A finding of the image rules, on the node that holds the image. */
export interface ImageFinding {
	readonly ruleId: "core/external-image" | "core/image-attachment";
	readonly node: ImageNode;
}

/** The fields of a tree node that the image rules read. */
export interface ImageNode {
	readonly type: string;
	readonly position?: {
		readonly start: { offset?: number };
		readonly end: { offset?: number };
	};
	readonly children?: ImageNode[];
	readonly access?: Access;
	readonly url: string;
	readonly identifier: string;
	readonly value: string;
}

/** Decodes percent-encoding; text that is not valid encoding stays as it is. */
function decode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/**
 * Reads an image source. A leading `./` and URL-encoding are accepted. Anything with a scheme (a
 * colon: `https:`, `data:`, `javascript:`), a protocol-relative `//host`, a path (`/` or `\`), a `..`
 * or an empty name is external. Any other source is an attachment name, lower-cased for matching.
 */
export function readSource(src: string): SourceReading {
	const relative = src.startsWith("./") ? src.slice(2) : src;
	const name = decode(relative);
	if (
		name === "" ||
		name.includes(":") ||
		/[/\\]/.test(name) ||
		name.includes("..")
	) {
		return { kind: "external" };
	}
	return { kind: "attachment", name: name.toLowerCase() };
}

/** Whether an image has no usable alternative text: missing, or only whitespace. */
export function missingAlt(alt: string | null | undefined): boolean {
	return alt === undefined || alt === null || alt.trim() === "";
}

/** One `<img ...>` tag, with its attributes (the value of a quoted, unquoted or valueless attribute). */
const IMG_TAG = /<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
/** One attribute of a tag: a name, then an optional quoted or unquoted value. */
const ATTRIBUTE =
	/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/**
 * The `<img>` tags of a raw HTML value. The first `src` and `alt` of a tag count, as in HTML; a
 * valueless attribute reads as an empty value. Other HTML is not read.
 */
export function rawImages(html: string): RawImage[] {
	const images: RawImage[] = [];
	for (const tag of html.matchAll(IMG_TAG)) {
		const attributes = new Map<string, string>();
		for (const attribute of (tag[1] as string).matchAll(ATTRIBUTE)) {
			const name = (attribute[1] as string).toLowerCase();
			if (!attributes.has(name)) {
				attributes.set(
					name,
					attribute[2] ?? attribute[3] ?? attribute[4] ?? "",
				);
			}
		}
		images.push({ src: attributes.get("src"), alt: attributes.get("alt") });
	}
	return images;
}

/** Whether a media type (with any parameters) is an embeddable image. */
export function embeddable(mime: string): boolean {
	const type = (mime.split(";")[0] as string).trim().toLowerCase();
	return EMBEDDABLE_IMAGE_TYPES.includes(type);
}

/** The finding for one image source at one node, or none when the source is a usable attachment. */
function judge(
	node: ImageNode,
	src: string,
	attachments: readonly AttachmentEntry[],
): ImageFinding | undefined {
	const reading = readSource(src);
	if (reading.kind === "external") {
		return { ruleId: "core/external-image", node };
	}
	const attachment = attachments.find(
		(entry) => entry.name.toLowerCase() === reading.name,
	);
	if (
		attachment === undefined ||
		!embeddable(attachment.mime) ||
		(attachment.access === "internal" && node.access !== "internal")
	) {
		return { ruleId: "core/image-attachment", node };
	}
	return undefined;
}

/** Calls `visit` on a node and on every node below it. */
function visit(node: ImageNode, visitor: (node: ImageNode) => void): void {
	visitor(node);
	for (const child of node.children ?? []) {
		visit(child, visitor);
	}
}

/**
 * The image findings of a tree, against the protocol's attachments. The findings are not sorted:
 * the lint engine sorts every diagnostic by position. A reference-style image is checked through the
 * first definition of its label; a reference without a definition is plain text and is not checked.
 */
export function imageFindings(
	root: Root,
	attachments: readonly AttachmentEntry[],
): ImageFinding[] {
	const definitions = new Map<string, string>();
	const sources: { node: ImageNode; src: string }[] = [];
	const references: ImageNode[] = [];
	visit(root as unknown as ImageNode, (node) => {
		if (node.type === "definition" && !definitions.has(node.identifier)) {
			definitions.set(node.identifier, node.url);
		}
		if (node.type === "image") {
			sources.push({ node, src: node.url });
		}
		if (node.type === "imageReference") {
			references.push(node);
		}
		if (node.type === "html" && !isSuppressionNode(node as unknown as Loose)) {
			for (const image of rawImages(node.value)) {
				if (image.src !== undefined) {
					sources.push({ node, src: image.src });
				}
			}
		}
	});
	const findings: ImageFinding[] = [];
	for (const { node, src } of sources) {
		const finding = judge(node, src, attachments);
		if (finding !== undefined) {
			findings.push(finding);
		}
	}
	for (const node of references) {
		// The parser makes a reference image only for a label with a definition; any other label is text.
		const src = definitions.get(node.identifier) as string;
		const finding = judge(node, src, attachments);
		if (finding !== undefined) {
			findings.push(finding);
		}
	}
	return findings;
}
