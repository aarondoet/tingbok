/*
 * What the chosen files hold. A `manifest.json` of Tingbok marks a protocol or the export of an instance, wherever it
 * lies, so an unpacked export works like its ZIP. Every other Markdown file is minutes from elsewhere.
 */
import * as v from "valibot";
import { parse } from "yaml";
import { sourceKey, TEXT_MAX } from "./actions.ts";
import { type NumberedPerson, numberedPeople } from "./attendees.ts";
import { readDate, writeDate } from "./dates.ts";
import { type SourceFile, TooLarge } from "./files.ts";

/** The version of the formats this reads. */
const FORMAT_VERSION = 1;
const MANIFEST_MAX = 5 * 1024 * 1024;
const PEOPLE_FILE_MAX = 100 * 1024 * 1024;

export interface SourceAttachment {
	name: string;
	access: "public" | "internal";
	mime: string;
	file: SourceFile;
}

export interface SourceProtocol {
	/** Names it in every import, so the same file is not imported twice. */
	key: string;
	/** Its name in the files. */
	name: string;
	/** Where the files say it belongs; minutes from elsewhere say nothing. */
	type?: { id: string; name: string; shortName: string };
	/** `2026-01-05` or `2026-01-05 18:30`, when the files say it. */
	date?: string;
	text: string;
	attachments: SourceAttachment[];
	/** The attachments whose file is missing. */
	missing: string[];
	/** The people its attendance list names by number. */
	people: NumberedPerson[];
}

/** Who a number is, as the export of the instance says. */
export interface SourcePerson {
	handle?: string;
	name?: string;
}

export type ProblemReason =
	/** Written by a version of Tingbok that this one does not know. */
	| "newer"
	/** Not what it says it is, or cut off. */
	| "damaged"
	| "too-long"
	/** The front matter cannot be read. */
	| "front-matter"
	/** Numbers of two instances would be mixed up. */
	| "second-instance";

export interface Problem {
	path: string;
	reason: ProblemReason;
}

export interface Source {
	protocols: SourceProtocol[];
	people: ReadonlyMap<string, SourcePerson>;
	problems: Problem[];
}

class Unreadable extends Error {
	constructor(readonly reason: ProblemReason) {
		super(reason);
	}
}

const marker = v.object({
	format: v.picklist(["tingbok-protocol", "tingbok-instance"]),
	formatVersion: v.number(),
});
const protocolManifest = v.object({
	protocol: v.object({
		id: v.string(),
		slug: v.string(),
		type: v.object({
			id: v.string(),
			name: v.string(),
			shortName: v.string(),
		}),
		date: v.string(),
	}),
	texts: v.array(v.object({ version: v.string(), path: v.string() })),
	attachments: v.array(
		v.object({
			name: v.string(),
			access: v.picklist(["public", "internal"]),
			mime: v.string(),
			path: v.nullable(v.string()),
		}),
	),
});
const instanceManifest = v.object({
	datasets: v.array(v.object({ key: v.string(), path: v.string() })),
});
const personRecord = v.object({
	id: v.string(),
	data: v.object({
		handle: v.nullish(v.string()),
		displayName: v.nullish(v.string()),
		mergedInto: v.nullish(v.string()),
	}),
});

const folderOf = (path: string): string =>
	path.slice(0, path.lastIndexOf("/") + 1);
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The text of a file, as the app writes it: without a byte order mark and with `\n`. */
async function textOf(file: SourceFile, limit: number): Promise<string> {
	// `text()` leaves out a byte order mark.
	return (await (await file.read(limit)).text()).replaceAll(/\r\n?/g, "\n");
}

/** The text of a protocol; one the server would refuse is refused here. */
async function minutesOf(file: SourceFile): Promise<string> {
	try {
		return await textOf(file, TEXT_MAX);
	} catch (error) {
		throw error instanceof TooLarge ? new Unreadable("too-long") : error;
	}
}

/** The front matter of a text; empty without one. */
export function frontMatterOf(text: string): Record<string, unknown> {
	const yaml = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(text)?.[1];
	if (yaml === undefined) return {};
	let value: unknown;
	try {
		value = parse(yaml);
	} catch {
		throw new Unreadable("front-matter");
	}
	if (value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new Unreadable("front-matter");
	}
	return value as Record<string, unknown>;
}

async function digestOf(text: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(text),
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

type Folder = ReadonlyMap<string, SourceFile>;

/** A protocol that Tingbok exported: the internal version when the files have it. */
async function exportedProtocol(
	folder: Folder,
	at: string,
	manifest: unknown,
): Promise<SourceProtocol> {
	const read = v.safeParse(protocolManifest, manifest);
	if (!read.success) throw new Unreadable("damaged");
	const { protocol, texts, attachments } = read.output;
	const key = `protocol:${protocol.id}`;
	const { path } =
		texts.find(({ version }) => version === "internal") ?? texts[0] ?? {};
	const file = path === undefined ? undefined : folder.get(at + path);
	const date = readDate(protocol.date);
	if (!v.is(sourceKey, key) || file === undefined || date === undefined) {
		throw new Unreadable("damaged");
	}
	const text = await minutesOf(file);
	const found: SourceAttachment[] = [];
	const missing: string[] = [];
	for (const { path, ...attachment } of attachments) {
		const file = path === null ? undefined : folder.get(at + path);
		if (file === undefined) missing.push(attachment.name);
		else found.push({ ...attachment, file });
	}
	return {
		key,
		name: protocol.slug,
		type: protocol.type,
		date: writeDate(date),
		text,
		attachments: found,
		missing,
		people: numberedPeople(frontMatterOf(text).attendees),
	};
}

/** The people of an exported instance by number. Somebody who was merged is who they were merged into. */
async function exportedPeople(
	folder: Folder,
	at: string,
	manifest: unknown,
): Promise<Map<string, SourcePerson>> {
	const read = v.safeParse(instanceManifest, manifest);
	if (!read.success) throw new Unreadable("damaged");
	const path = read.output.datasets.find(
		({ key }) => key === "builtin:people/people",
	)?.path;
	// Without the people plugin there are none.
	if (path === undefined) return new Map();
	const file = folder.get(at + path);
	if (file === undefined) throw new Unreadable("damaged");
	const records = new Map<string, v.InferOutput<typeof personRecord>["data"]>();
	try {
		for (const line of (await textOf(file, PEOPLE_FILE_MAX)).split("\n")) {
			if (line === "") continue;
			const { id, data } = v.parse(personRecord, JSON.parse(line));
			records.set(id, data);
		}
	} catch {
		throw new Unreadable("damaged");
	}
	const people = new Map<string, SourcePerson>();
	for (const [id, own] of records) {
		const { handle, displayName } =
			(own.mergedInto && records.get(own.mergedInto)) || own;
		people.set(id, {
			...(handle ? { handle } : {}),
			...(displayName ? { name: displayName } : {}),
		});
	}
	return people;
}

/** The path a link in a text means, from the folder of the text; nothing for an address. */
function resolve(at: string, link: string): string | undefined {
	if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(link)) return undefined;
	const path = at.split("/").slice(0, -1);
	let parts;
	try {
		parts = decodeURIComponent(link).split("/");
	} catch {
		return undefined;
	}
	for (const part of parts) {
		if (part === "..") path.pop();
		else if (part !== ".") path.push(part);
	}
	return path.join("/");
}

/** The types of files that minutes link to, for those the browser does not name. */
const MIME: Readonly<Record<string, string>> = {
	csv: "text/csv",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	gif: "image/gif",
	jpeg: "image/jpeg",
	jpg: "image/jpeg",
	odt: "application/vnd.oasis.opendocument.text",
	pdf: "application/pdf",
	png: "image/png",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	txt: "text/plain",
	webp: "image/webp",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	zip: "application/zip",
};
const mimeOf = (name: string): string =>
	MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ??
	"application/octet-stream";

/** Minutes from elsewhere: a Markdown file. The files it links to become attachments, which have no folders. */
async function looseMinutes(
	folder: Folder,
	{ path, ...file }: SourceFile,
): Promise<SourceProtocol> {
	const original = await minutesOf({ path, ...file });
	const frontMatter = frontMatterOf(original);
	const attachments = new Map<string, SourceAttachment>();
	const taken = new Set<string>();
	const text = original.replaceAll(
		/(\]\()(<[^<>\n]*>|[^()\s<>]+)/g,
		(whole, before: string, link: string) => {
			const linked = resolve(folderOf(path), link.replace(/^<(.*)>$/, "$1"));
			const target = linked === undefined ? undefined : folder.get(linked);
			// A link to other minutes stays: they are a protocol of their own.
			if (target === undefined || /\.md$/i.test(target.path)) return whole;
			let attachment = attachments.get(target.path);
			if (attachment === undefined) {
				const [, stem, extension] = /^(.+?)(\.[^.]*)?$/.exec(
					nameOf(target.path),
				)!;
				let name = nameOf(target.path);
				for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
					name = `${stem}-${n}${extension ?? ""}`;
				}
				taken.add(name.toLowerCase());
				attachment = {
					name,
					access: "internal",
					mime: mimeOf(name),
					file: target,
				};
				attachments.set(target.path, attachment);
			}
			return before + encodeURIComponent(attachment.name);
		},
	);
	const date =
		readDate(frontMatter.date) ??
		readDate(/\d{4}-\d{2}-\d{2}/.exec(nameOf(path))?.[0]);
	return {
		key: `file:${await digestOf(original)}`,
		name: path,
		...(date === undefined ? {} : { date: writeDate(date) }),
		text,
		attachments: [...attachments.values()],
		missing: [],
		people: numberedPeople(frontMatter.attendees),
	};
}

/** Reads what the folders hold. A file that cannot be read is a problem of its own and stops nothing. */
export async function readSource(
	folders: readonly (readonly SourceFile[])[],
): Promise<Source> {
	const protocols = new Map<string, SourceProtocol>();
	const problems: Problem[] = [];
	let people: ReadonlyMap<string, SourcePerson> | undefined;
	const attempt = async (path: string, read: () => Promise<unknown>) => {
		try {
			await read();
		} catch (error) {
			problems.push({
				path,
				// Whatever else fails is a file that ends early or that the archive describes wrongly.
				reason: error instanceof Unreadable ? error.reason : "damaged",
			});
		}
	};
	const add = (protocol: SourceProtocol) => {
		if (!protocols.has(protocol.key)) protocols.set(protocol.key, protocol);
	};

	for (const files of folders) {
		const folder: Folder = new Map(files.map((file) => [file.path, file]));
		/** The folders that Tingbok wrote: the Markdown in them is no loose minutes. */
		const written: string[] = [];
		/** The exports of instances that are left out, with every protocol in them. */
		const refused: string[] = [];
		// The manifest of an instance comes before those of its protocols.
		const manifests = files
			.filter(({ path }) => nameOf(path) === "manifest.json")
			.toSorted((a, b) => folderOf(a.path).length - folderOf(b.path).length);
		for (const file of manifests) {
			const at = folderOf(file.path);
			if (refused.some((folder) => at.startsWith(folder))) continue;
			await attempt(file.path, async () => {
				let manifest: unknown;
				try {
					manifest = JSON.parse(await textOf(file, MANIFEST_MAX));
				} catch {
					// Other programs have a file of this name too.
					return;
				}
				const { success, output } = v.safeParse(marker, manifest);
				if (!success) return;
				written.push(at);
				const isInstance = output.format === "tingbok-instance";
				if (
					isInstance &&
					(people !== undefined || output.formatVersion > FORMAT_VERSION)
				) {
					refused.push(at);
				}
				if (output.formatVersion > FORMAT_VERSION) {
					throw new Unreadable("newer");
				}
				if (!isInstance) {
					add(await exportedProtocol(folder, at, manifest));
				} else if (people !== undefined) {
					throw new Unreadable("second-instance");
				} else {
					people = await exportedPeople(folder, at, manifest);
				}
			});
		}
		for (const file of files) {
			if (!/\.md$/i.test(file.path)) continue;
			if (written.some((at) => file.path.startsWith(at))) continue;
			await attempt(file.path, async () =>
				add(await looseMinutes(folder, file)),
			);
		}
	}
	return {
		protocols: [...protocols.values()],
		people: people ?? new Map(),
		problems,
	};
}
