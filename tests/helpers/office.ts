/** Reads a Word (.docx) or OpenDocument (.odt) file in tests: its text, a line for each paragraph, and its title. */
import { readZip, zipText } from "./zip.ts";

export type OfficeFile = {
	text: string;
	/** The title in the file's properties. */
	title: string | undefined;
	/** The markup of the text, for what a test wants to know about its form. */
	xml: string;
	/** The paths of the images in the file. */
	images: string[];
};

const PARTS = {
	docx: {
		body: "word/document.xml",
		properties: "docProps/core.xml",
		paragraph: /<\/w:p>/g,
	},
	odt: {
		body: "content.xml",
		properties: "meta.xml",
		paragraph: /<\/text:(?:p|h)>/g,
	},
} as const;

const ENTITIES: Readonly<Record<string, string>> = {
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	amp: "&",
};

const plain = (xml: string): string =>
	xml
		.replace(/<[^>]*>/g, "")
		.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ENTITIES[name]!);

export async function readOffice(
	bytes: Uint8Array,
	format: keyof typeof PARTS,
): Promise<OfficeFile> {
	const files = await readZip(bytes);
	const { body, properties, paragraph } = PARTS[format];
	const xml = zipText(files, body);
	const title = /<dc:title>([^<]*)<\/dc:title>/.exec(
		zipText(files, properties),
	)?.[1];
	return {
		// Pandoc breaks lines between tags, where they mean nothing.
		text: plain(xml.replaceAll("\n", " ").replace(paragraph, "\n")),
		title: title && plain(title),
		xml,
		images: [...files.keys()].filter((path) =>
			/\.(png|jpe?g|gif|webp)$/.test(path),
		),
	};
}
