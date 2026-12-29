/*
 * A folder on a WebDAV server, such as Nextcloud. A file never takes the place of one that the plugin did not put
 * there: when a name is taken by something else, the next version is used.
 */
import type { OutboundHttp, OutboundInit } from "@tingbok/plugin-sdk";
import { refusedBy, RefusedError } from "./refusal.ts";
import {
	type Access,
	type Delivery,
	type Service,
	UPLOAD_TIMEOUT_MS,
} from "./services.ts";

/** How many names are tried for one file. */
const NAMES_MAX = 100;

const encode = (path: string): string =>
	path.split("/").map(encodeURIComponent).join("/");

/** The path of a version: the first has none in its name. */
const pathOfVersion = (base: string, version: number): string =>
	version === 1 ? `${base}.pdf` : `${base} v${version}.pdf`;

export function createWebdav(
	http: OutboundHttp,
	{ address, login, secret }: Pick<Access, "address" | "login" | "secret">,
): Service {
	const authorization = `Basic ${Buffer.from(`${login}:${secret}`).toString("base64")}`;
	const call = (method: string, path: string, init: OutboundInit = {}) =>
		http.fetch(new URL(encode(path), address), {
			...init,
			method,
			headers: { authorization, "user-agent": "Tingbok", ...init.headers },
		});

	/** What is at a path: nothing, this file, or something else. */
	const look = async (path: string, bytes: Uint8Array) => {
		const response = await call("GET", path, { timeoutMs: UPLOAD_TIMEOUT_MS });
		if (response.status === 404) return "nothing";
		if (!response.ok) throw refusedBy(response);
		const there = Buffer.from(await response.arrayBuffer());
		return there.equals(bytes) ? "same" : "other";
	};

	const put = async (
		path: string,
		bytes: Uint8Array,
		{ overwrite }: { overwrite: boolean },
	) => {
		const response = await call("PUT", path, {
			body: bytes as BodyInit,
			timeoutMs: UPLOAD_TIMEOUT_MS,
			headers: {
				"content-type": "application/pdf",
				...(overwrite ? {} : { "if-none-match": "*" }),
			},
		});
		if (!response.ok) throw refusedBy(response);
	};

	/** Makes the folders of a path. One that is there already is refused, and the file shows whether all are. */
	const makeFolders = async (path: string) => {
		const parts = path.split("/").slice(0, -1);
		for (const index of parts.keys()) {
			await call("MKCOL", `${parts.slice(0, index + 1).join("/")}/`);
		}
	};

	const deliver = async ({
		bytes,
		base,
		correction,
		current,
		place,
		earlier,
	}: Delivery) => {
		await makeFolders(`${base}.pdf`);
		// Sent again: it is there, or it goes back to where it was.
		if (place !== null) {
			const found = await look(place, bytes);
			if (found === "nothing") await put(place, bytes, { overwrite: false });
			if (found !== "other") return { place };
		}
		if (correction === "replace" && current !== null) {
			await put(current, bytes, { overwrite: true });
			return { place: current };
		}
		const first = earlier + 1;
		for (let version = first; version < first + NAMES_MAX; version += 1) {
			const path = pathOfVersion(base, version);
			const found = await look(path, bytes);
			if (found === "nothing") await put(path, bytes, { overwrite: false });
			if (found !== "other") return { place: path };
		}
		throw new RefusedError({ problem: "names-taken" });
	};

	const check = async () => {
		const response = await call("PROPFIND", "", { headers: { depth: "0" } });
		// Anything else than a list of properties is no WebDAV folder, such as the start page of a cloud.
		if (response.status === 207) return;
		throw response.ok || response.status === 405
			? new RefusedError({ problem: "not-webdav" })
			: refusedBy(response);
	};

	return { deliver, check };
}
