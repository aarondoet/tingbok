/* What the two services have in common for the rest of the plugin. */
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import { createPaperless } from "./paperless.ts";
import type { Correction, Kind } from "./types.ts";
import { createWebdav } from "./webdav.ts";

/** How to reach a target, with its secret opened. */
export type Access = {
	kind: Kind;
	/** Ends with a slash. */
	address: string;
	/** The user name of a WebDAV server. */
	login: string;
	secret: string;
};

/** A file on its way, and what is known of the protocol in this target. */
export type Delivery = {
	bytes: Uint8Array;
	/** The path without version and ending, or the title. */
	base: string;
	/** `YYYY-MM-DD`. */
	date: string;
	correction: Correction;
	/** The names of what sorts a document in Paperless. */
	tags: string[];
	correspondent: string;
	documentType: string;
	/** Where the protocol's newest file is; null before the first. */
	current: string | null;
	/** Where this very file is, when it was sent before and is sent again. */
	place: string | null;
	/** What the service works on since an earlier attempt. */
	task: string | null;
	/** How many files of the protocol came before this one. */
	earlier: number;
};

/** Where the file is now, or what the service still works on. */
export type Delivered = { place: string } | { task: string };

export interface Service {
	/** Puts a file into the archive. The same file twice changes nothing. Throws when the service does not take it. */
	deliver(delivery: Delivery): Promise<Delivered>;
	/** Whether the address, the login and the secret work. Throws when not. */
	check(): Promise<void>;
}

/** How long a request with a file may take. */
export const UPLOAD_TIMEOUT_MS = 60_000;

export const serviceOf = (http: OutboundHttp, access: Access): Service =>
	access.kind === "webdav"
		? createWebdav(http, access)
		: createPaperless(http, access);

/** An address in its normal form, with a slash at the end, or `undefined` when nothing can be sent to it. */
export function addressOf(text: string): string | undefined {
	if (!URL.canParse(text)) return undefined;
	const url = new URL(text);
	if (!["https:", "http:"].includes(url.protocol)) return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	url.hash = "";
	url.search = "";
	if (!url.pathname.endsWith("/")) url.pathname += "/";
	return url.href;
}
