/** Reads a ZIP archive in tests: every entry's path and bytes, in the archive's order. */
import { type Entry, fromBuffer } from "yauzl";

export type ZipFiles = Map<string, Buffer>;

export function readZip(bytes: Uint8Array): Promise<ZipFiles> {
	return new Promise((resolve, reject) => {
		fromBuffer(Buffer.from(bytes), { lazyEntries: true }, (error, zip) => {
			if (error) return reject(error);
			const files: ZipFiles = new Map();
			zip.on("error", reject);
			zip.on("end", () => resolve(files));
			zip.on("entry", (entry: Entry) => {
				zip.openReadStream(entry, (failure, stream) => {
					if (failure) return reject(failure);
					const chunks: Buffer[] = [];
					stream.on("data", (chunk: Buffer) => chunks.push(chunk));
					stream.on("error", reject);
					stream.on("end", () => {
						files.set(entry.fileName, Buffer.concat(chunks));
						zip.readEntry();
					});
				});
			});
			zip.readEntry();
		});
	});
}

/** An entry's text; fails when the archive has no such entry. */
export function zipText(files: ZipFiles, path: string): string {
	const bytes = files.get(path);
	if (bytes === undefined) {
		throw new Error(`No ${path} in: ${[...files.keys()].join(", ")}`);
	}
	return bytes.toString("utf8");
}

/** The records of a JSON lines entry. */
export function zipLines(
	files: ZipFiles,
	path: string,
): Record<string, unknown>[] {
	return zipText(files, path)
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}
