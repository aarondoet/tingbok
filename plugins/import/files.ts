/*
 * The files somebody chose, as folders of files: a ZIP is read here in the browser, because the server takes no large
 * requests. A size in a ZIP is only a claim, so every read stops at its limit.
 */
import {
	BlobReader,
	configure,
	type FileEntry,
	ZipReader,
} from "@zip.js/zip.js/lib/zip-core-native.js";

// The browser decompresses by itself; a worker would be another script to allow.
configure({ useWebWorkers: false });

/** The most files of one ZIP. */
const ENTRIES_MAX = 200_000;

/** A file is larger than a read allows. */
export class TooLarge extends Error {}

export interface SourceFile {
	/** The path in its folder, with `/`. */
	path: string;
	/** The bytes; refused with `TooLarge` above the limit. */
	read(limit: number): Promise<Blob>;
}

export interface Chosen {
	/** The files of each ZIP, and those chosen by themselves or with a folder. */
	folders: SourceFile[][];
	/** The names of ZIPs that cannot be read. */
	damaged: string[];
}

/** What computers leave in folders and archives without being asked. */
const isJunk = (path: string): boolean =>
	path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX");

const fromDisk = (file: File): SourceFile => ({
	path: file.webkitRelativePath || file.name,
	read: async (limit) => {
		if (file.size > limit) throw new TooLarge(file.name);
		return file;
	},
});

const fromZip = (entry: FileEntry): SourceFile => ({
	path: entry.filename,
	read: async (limit) => {
		const chunks: Uint8Array<ArrayBuffer>[] = [];
		let size = 0;
		await entry.getData(
			new WritableStream<Uint8Array<ArrayBuffer>>({
				write(chunk) {
					size += chunk.byteLength;
					if (size > limit) throw new TooLarge(entry.filename);
					chunks.push(chunk);
				},
			}),
			{ checkSignature: true },
		);
		return new Blob(chunks);
	},
});

async function filesOfZip(zip: Blob, max: number): Promise<SourceFile[]> {
	const files: SourceFile[] = [];
	// Paths out of the archive ("../") are refused by the reader.
	for await (const entry of new ZipReader(
		new BlobReader(zip),
	).getEntriesGenerator()) {
		if (files.length === max) throw new TooLarge("Too many files");
		if (!entry.directory) files.push(fromZip(entry));
	}
	return files;
}

/** Reads the names of all chosen files, those in ZIPs too. */
export async function openFiles(
	files: readonly File[],
	entriesMax = ENTRIES_MAX,
): Promise<Chosen> {
	const loose: SourceFile[] = [];
	const folders: SourceFile[][] = [];
	const damaged: string[] = [];
	for (const file of files) {
		if (!file.name.toLowerCase().endsWith(".zip")) {
			loose.push(fromDisk(file));
			continue;
		}
		try {
			folders.push(await filesOfZip(file, entriesMax));
		} catch {
			damaged.push(file.name);
		}
	}
	return {
		folders: [...folders, loose].map((folder) =>
			folder.filter(({ path }) => !isJunk(path)),
		),
		damaged,
	};
}
