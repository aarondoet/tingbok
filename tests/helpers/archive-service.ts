import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

/* Two services that keep documents, on this machine: a WebDAV server and Paperless-ngx, as far as uploads need them. */

/** What a test makes the service answer next, instead of doing what was asked. */
type Answer = { status: number; headers?: Record<string, string> };
type Reply = { status: number; body?: string | Uint8Array | object };

const bodyOf = async (request: IncomingMessage): Promise<Buffer> => {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks);
};

async function listen(
	reply: (
		request: IncomingMessage,
		body: Buffer,
		url: URL,
	) => Reply | Promise<Reply>,
) {
	const requests: string[] = [];
	const answers: Answer[] = [];
	const server = createServer((request, response) => {
		void (async () => {
			const body = await bodyOf(request);
			const url = new URL(request.url!, "http://localhost");
			requests.push(
				`${request.method} ${decodeURIComponent(url.pathname)}${url.search}`,
			);
			const forced = answers.shift();
			if (forced !== undefined) {
				response.writeHead(forced.status, forced.headers).end();
				return;
			}
			const { status, body: content = "" } = await reply(request, body, url);
			const isJson = !(
				typeof content === "string" || content instanceof Uint8Array
			);
			response.writeHead(
				status,
				isJson ? { "content-type": "application/json" } : {},
			);
			response.end(isJson ? JSON.stringify(content) : content);
		})();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return {
		origin: `http://127.0.0.1:${port}`,
		requests,
		/** The answers to the next requests; after them the service works. */
		answers,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

/** A WebDAV server with one account, `archive` with the password `secret`, and an empty folder `/dav/`. */
export async function startWebdav() {
	const files = new Map<string, Buffer>();
	const folders = new Set(["/dav/"]);
	const authorization = `Basic ${Buffer.from("archive:secret").toString("base64")}`;
	const parentOf = (path: string) =>
		path.replace(/\/$/, "").replace(/[^/]*$/, "");
	const service = await listen((request, body, url) => {
		if (request.headers.authorization !== authorization) return { status: 401 };
		const path = decodeURIComponent(url.pathname);
		switch (request.method) {
			case "PROPFIND":
				return folders.has(path)
					? { status: 207, body: "<multistatus/>" }
					: { status: 404 };
			case "MKCOL":
				if (folders.has(path)) return { status: 405 };
				if (!folders.has(parentOf(path))) return { status: 409 };
				folders.add(path);
				return { status: 201 };
			case "GET": {
				const file = files.get(path);
				return file === undefined
					? { status: 404 }
					: { status: 200, body: file };
			}
			case "PUT":
				if (!folders.has(parentOf(path))) return { status: 409 };
				if (request.headers["if-none-match"] === "*" && files.has(path)) {
					return { status: 412 };
				}
				files.set(path, body);
				return { status: 201 };
			default:
				return { status: 405 };
		}
	});
	return { ...service, url: `${service.origin}/dav/`, files, folders };
}

export type StoredDocument = {
	id: number;
	fields: Record<string, string[]>;
	/** The first version, then the later ones. */
	versions: { id: number; label?: string; content: Buffer }[];
};

/** Paperless-ngx with the token `secret`. It works on an upload for a while (`options.busy`). */
export async function startPaperless() {
	const documents = new Map<number, StoredDocument>();
	const trash: number[] = [];
	const names: Record<string, string[]> = {
		tags: [],
		correspondents: [],
		document_types: [],
	};
	const tasks = new Map<string, { asked: number; finish: () => Task }>();
	const options = {
		/** Document versions exist since version 3. */
		major: 3 as 2 | 3,
		refusesDuplicates: false,
		/** What a task says instead of storing the document. */
		failure: undefined as string | undefined,
		/** How often a task answers that it is still working. */
		busy: 1,
	};
	let lastId = 0;
	const checksumOf = (content: Buffer) =>
		createHash(options.major === 3 ? "sha256" : "md5")
			.update(content)
			.digest("hex");
	const holderOf = (checksum: string) =>
		[...documents.values()].find(({ versions }) =>
			versions.some(({ content }) => checksumOf(content) === checksum),
		);
	type Task = {
		status: string;
		result: string | null;
		related_document: string | number | null;
	};
	const take = (store: () => number, content: Buffer) => {
		const task = crypto.randomUUID();
		tasks.set(task, {
			asked: 0,
			finish: () => {
				if (options.failure !== undefined) {
					return {
						status: "FAILURE",
						result: options.failure,
						related_document: null,
					};
				}
				const same = holderOf(checksumOf(content));
				if (options.refusesDuplicates && same !== undefined) {
					return {
						status: "FAILURE",
						result: `Not consuming minutes.pdf: It is a duplicate of Minutes (#${same.id})`,
						related_document: null,
					};
				}
				const id = store();
				return {
					status: "SUCCESS",
					result: `Success. New document id ${id} created`,
					// Text in version 2, a number since version 3.
					related_document: options.major === 3 ? id : String(id),
				};
			},
		});
		return { status: 200, body: JSON.stringify(task) };
	};
	const formOf = async (request: IncomingMessage, body: Buffer) => {
		const form = await new Response(new Uint8Array(body), {
			headers: { "content-type": request.headers["content-type"]! },
		}).formData();
		const fields: Record<string, string[]> = {};
		let content = Buffer.alloc(0);
		for (const [name, value] of form) {
			if (typeof value === "string") (fields[name] ??= []).push(value);
			else {
				content = Buffer.from(await value.arrayBuffer());
				fields["file"] = [value.name];
			}
		}
		return { fields, content };
	};
	const service = await listen(async (request, body, url) => {
		if (request.headers.authorization !== "Token secret") {
			return { status: 401, body: { detail: "Invalid token." } };
		}
		if (request.headers.accept !== "application/json; version=9") {
			return { status: 406 };
		}
		const [, path, id, action] =
			/^\/api\/([a-z_]+)\/(?:(\w+)\/)?(?:(\w+)\/)?$/.exec(url.pathname) ?? [];
		const isPost = request.method === "POST";
		if (path === "tasks") {
			const key = url.searchParams.get("task_id")!;
			const task = tasks.get(key);
			if (task === undefined) return { status: 200, body: [] };
			task.asked += 1;
			if (task.asked <= options.busy) {
				const started = {
					status: "STARTED",
					result: null,
					related_document: null,
				};
				return { status: 200, body: [started] };
			}
			const done = task.finish();
			task.finish = () => done;
			return { status: 200, body: [done] };
		}
		if (path !== undefined && path in names) {
			const known = names[path]!;
			if (isPost) {
				known.push((JSON.parse(body.toString()) as { name: string }).name);
				return { status: 201, body: { id: known.length } };
			}
			const name = url.searchParams.get("name__iexact")!.toLowerCase();
			const index = known.findIndex((entry) => entry.toLowerCase() === name);
			return {
				status: 200,
				body: { results: index === -1 ? [] : [{ id: index + 1 }] },
			};
		}
		if (path !== "documents") return { status: 404 };
		if (id === undefined) {
			const checksum = url.searchParams.get("checksum__iexact");
			// The list only knows the first version of a document.
			const found = [...documents.values()].filter(
				({ versions }) =>
					checksum === null || checksumOf(versions[0]!.content) === checksum,
			);
			return {
				status: 200,
				body: { results: found.map((entry) => ({ id: entry.id })) },
			};
		}
		if (id === "post_document" && isPost) {
			const { fields, content } = await formOf(request, body);
			return take(() => {
				lastId += 1;
				documents.set(lastId, {
					id: lastId,
					fields,
					versions: [{ id: lastId, content }],
				});
				return lastId;
			}, content);
		}
		const found = documents.get(Number(id));
		if (found === undefined) return { status: 404 };
		if (action === "update_version" && isPost) {
			if (options.major < 3) return { status: 404 };
			const { fields, content } = await formOf(request, body);
			return take(() => {
				lastId += 1;
				found.versions.push({
					id: lastId,
					label: fields["version_label"]![0]!,
					content,
				});
				return lastId;
			}, content);
		}
		if (request.method === "DELETE") {
			documents.delete(found.id);
			trash.push(found.id);
			return { status: 204 };
		}
		return {
			status: 200,
			body:
				options.major === 3
					? {
							id: found.id,
							versions: found.versions.toReversed().map((version) => ({
								id: version.id,
								checksum: checksumOf(version.content),
							})),
						}
					: { id: found.id },
		};
	});
	return {
		...service,
		url: `${service.origin}/`,
		documents,
		trash,
		names,
		tasks,
		options,
	};
}
