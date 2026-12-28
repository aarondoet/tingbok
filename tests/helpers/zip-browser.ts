/** Writes a ZIP archive in tests, also in the browser, where `zip.ts` cannot run. */
import {
	configure,
	TextReader,
	Uint8ArrayReader,
	Uint8ArrayWriter,
	ZipWriter,
} from "@zip.js/zip.js/lib/zip-core-native.js";

configure({ useWebWorkers: false });

/** The bytes of an archive with these files, by path. */
export async function writeZip(
	files: Readonly<Record<string, string | Uint8Array<ArrayBuffer>>>,
	options: { zip64?: boolean } = {},
): Promise<Uint8Array<ArrayBuffer>> {
	const zip = new ZipWriter(new Uint8ArrayWriter(), options);
	for (const [path, content] of Object.entries(files)) {
		await zip.add(
			path,
			typeof content === "string"
				? new TextReader(content)
				: new Uint8ArrayReader(content),
		);
	}
	return zip.close();
}
