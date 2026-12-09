/*
 * Images and attachments: the reading of an image source (an attachment name or not), the raw
 * `<img>` reader, the alternative-text check and the document findings (external sources, unknown,
 * non-image and internal-from-public attachments, reference-style images, raw HTML).
 */
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import {
	type AttachmentEntry,
	EMBEDDABLE_IMAGE_TYPES,
	imageFindings,
	missingAlt,
	rawImages,
	readSource,
} from "./images.ts";
import { parse } from "./parse.ts";

const PUBLIC_PNG: AttachmentEntry = {
	name: "image.jpg",
	access: "public",
	mime: "image/jpeg",
};

const INTERNAL_PNG: AttachmentEntry = {
	name: "secret.png",
	access: "internal",
	mime: "image/png",
};

const attachments: readonly AttachmentEntry[] = [
	PUBLIC_PNG,
	INTERNAL_PNG,
	{ name: "report.pdf", access: "public", mime: "application/pdf" },
	{ name: "logo.svg", access: "public", mime: "image/svg+xml" },
	{ name: "My Photo.PNG", access: "public", mime: "IMAGE/PNG; charset=x" },
];

/** The findings of a text, as `rule @ text of the image` pairs in document order. */
function findings(
	text: string,
	list: readonly AttachmentEntry[] = attachments,
) {
	return imageFindings(parse(text) as Root, list).map((finding) => {
		const { start, end } = finding.node.position ?? { start: {}, end: {} };
		return `${finding.ruleId} @ ${text.slice(start.offset, end.offset)}`;
	});
}

describe("readSource", () => {
	it.each([
		["image.jpg", "image.jpg"],
		["./image.jpg", "image.jpg"],
		["My%20Photo.png", "my photo.png"],
		["IMAGE.JPG", "image.jpg"],
		["a%zz.png", "a%zz.png"],
	])("reads %s as the attachment name %s", (src, name) => {
		expect(readSource(src)).toEqual({ kind: "attachment", name });
	});

	it.each([
		["https://example.org/a.png"],
		["http://example.org/a.png"],
		["//host/a.png"],
		["data:image/png;base64,AAAA"],
		["javascript:alert(1)"],
		["mailto:someone@example.org"],
		["../a.png"],
		["dir/a.png"],
		["/a.png"],
		["dir\\a.png"],
		["a..b.png"],
		["%2e%2e/a.png"],
		["%2Fa.png"],
		["a:b.png"],
		[""],
		["./"],
	])("reads %s as external", (src) => {
		expect(readSource(src)).toEqual({ kind: "external" });
	});
});

describe("missingAlt", () => {
	it.each([[undefined], [null], [""], ["   "], ["\n\t"]])(
		"treats %j as missing alternative text",
		(alt) => {
			expect(missingAlt(alt)).toBe(true);
		},
	);

	it("accepts a text with words", () => {
		expect(missingAlt("A sketch of the room")).toBe(false);
	});
});

describe("rawImages", () => {
	it("reads the source and the alternative text of an image tag", () => {
		expect(rawImages('<img src="a.png" alt="A">')).toEqual([
			{ src: "a.png", alt: "A" },
		]);
	});

	it("reads single-quoted and unquoted values, and any letter case", () => {
		expect(rawImages("<IMG SRC='x.png' ALT=y>")).toEqual([
			{ src: "x.png", alt: "y" },
		]);
	});

	it("reads an attribute without a value as an empty value", () => {
		expect(rawImages("<img src alt>")).toEqual([{ src: "", alt: "" }]);
	});

	it("keeps an angle bracket inside a quoted value", () => {
		expect(rawImages('<img alt="a > b" src="x.png">')).toEqual([
			{ src: "x.png", alt: "a > b" },
		]);
	});

	it("reads no source and no alternative text when the tag has neither", () => {
		expect(rawImages("<img>")).toEqual([{}]);
	});

	it("reads the first of two sources, as HTML does", () => {
		expect(rawImages('<img src="a.png" src="b.png">')).toEqual([
			{ src: "a.png" },
		]);
	});

	it("reads every image tag of one HTML node and no other tag", () => {
		expect(
			rawImages('<p>x</p><img src="a.png"/><imgx src="no"><img src="b.png">'),
		).toEqual([{ src: "a.png" }, { src: "b.png" }]);
	});
});

describe("imageFindings", () => {
	it("reports an external source and passes an attachment name", () => {
		expect(
			findings("![a](https://example.org/a.png)\n\n![b](image.jpg)\n"),
		).toEqual(["core/external-image @ ![a](https://example.org/a.png)"]);
	});

	it("passes an attachment reached through a leading ./ and URL encoding", () => {
		expect(findings("![a](./My%20Photo.png)\n")).toEqual([]);
	});

	it("reports a name that matches no attachment as unknown", () => {
		expect(findings("![a](missing.png)\n")).toEqual([
			"core/image-attachment @ ![a](missing.png)",
		]);
	});

	it("reports a file that is not an embeddable image, SVG included", () => {
		expect(findings("![a](report.pdf)\n\n![b](logo.svg)\n")).toEqual([
			"core/image-attachment @ ![a](report.pdf)",
			"core/image-attachment @ ![b](logo.svg)",
		]);
	});

	it("reports an internal attachment in public text, and passes it in an internal part", () => {
		expect(
			findings(
				"![a](secret.png)\n\n## Private {internal}\n\n![b](secret.png)\n",
			),
		).toEqual(["core/image-attachment @ ![a](secret.png)"]);
	});

	it("reports an internal attachment in a public list item, and passes it in an internal one", () => {
		expect(
			findings("- ![a](secret.png)\n- ![b](secret.png) {internal}\n"),
		).toEqual(["core/image-attachment @ ![a](secret.png)"]);
	});

	it("reports an external image inside a link", () => {
		expect(findings("[![a](https://example.org/a.png)](image.jpg)\n")).toEqual([
			"core/external-image @ ![a](https://example.org/a.png)",
		]);
	});

	it("checks a reference-style image through its definition", () => {
		expect(findings("![a][pic]\n\n[pic]: https://example.org/a.png\n")).toEqual(
			["core/external-image @ ![a][pic]"],
		);
	});

	it("takes the first of several definitions of one label", () => {
		expect(
			findings("![a][pic]\n\n[pic]: image.jpg\n\n[pic]: https://example.org\n"),
		).toEqual([]);
	});

	it("leaves a reference without a definition alone, since it is plain text", () => {
		expect(findings("![a][nowhere]\n")).toEqual([]);
	});

	it("checks the source of a raw HTML image in a block and in a paragraph", () => {
		expect(
			findings(
				'<img src="https://example.org/a.png" alt="A">\n\nText <img src="missing.png" alt="B"> more\n',
			),
		).toEqual([
			'core/external-image @ <img src="https://example.org/a.png" alt="A">',
			'core/image-attachment @ <img src="missing.png" alt="B">',
		]);
	});

	it("does not check the source of a raw HTML tag that is not an image", () => {
		expect(findings('<a href="https://example.org">link</a>\n')).toEqual([]);
	});

	it("leaves a raw HTML image without a source to the alternative-text check", () => {
		expect(findings('<img alt="A">\n')).toEqual([]);
	});

	it("reads the attachment of a raw HTML image in an internal part as internal", () => {
		expect(
			findings('## Private {internal}\n\n<img src="secret.png" alt="A">\n'),
		).toEqual([]);
	});

	it("exposes the embeddable image types", () => {
		expect(EMBEDDABLE_IMAGE_TYPES).toEqual([
			"image/png",
			"image/jpeg",
			"image/gif",
			"image/webp",
		]);
	});
});
