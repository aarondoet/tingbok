/**
 * An in-process CalDAV server for the calendar plugin's tests: discovery (the principal, the home set and the
 * calendars), objects with ETags and the preconditions the push relies on (`If-None-Match: *` on create,
 * `If-Match` on update and delete: 412 on a mismatch, 404 for a missing object), and basic authentication. It
 * keeps every object in memory and records the requests it answered.
 */
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeCaldavOptions {
	username: string;
	password: string;
	/** The calendars of the account: their names (the path segment) and display names. */
	calendars?: {
		name: string;
		displayName: string;
		/** The component kinds the calendar holds (default: events only). */
		components?: string[];
		/** Whether the server reports the calendar's change tag (default: yes). */
		ctag?: boolean;
	}[];
	/**
	 * Whether the server answers `sync-collection` REPORTs (default: yes). Without it a REPORT is refused with 501,
	 * so a client has to fall back to listing the ETags of a collection.
	 */
	syncCollection?: boolean;
}

export interface StoredObject {
	etag: string;
	data: string;
}

export interface RecordedRequest {
	method: string;
	path: string;
	headers: Record<string, string | string[] | undefined>;
	body: string;
}

export interface FakeCaldav {
	/** The server's base URL (`http://127.0.0.1:<port>`). */
	url: string;
	/** The calendars' absolute URLs, by name. */
	calendarUrl(name: string): string;
	/** The objects of all calendars, by path. */
	objects: Map<string, StoredObject>;
	/** Every request answered, in order. */
	requests: RecordedRequest[];
	/** Sets an object as another client would (changes its ETag). */
	externalWrite(path: string, data: string): void;
	/** Removes an object as another client would. */
	externalRemove(path: string): void;
	/** How many `sync-collection` REPORTs were answered (the fallback path of a client never sends one). */
	syncReports: number;
	close(): Promise<void>;
}

const BASE_PATH = "/dav";

function basicOk(
	header: string | undefined,
	username: string,
	password: string,
): boolean {
	if (header === undefined || !header.startsWith("Basic ")) return false;
	const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
	return decoded === `${username}:${password}`;
}

function readBody(request: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		let text = "";
		request.on("data", (chunk: Buffer) => {
			text += chunk.toString("utf8");
		});
		request.on("end", () => resolve(text));
	});
}

function send(
	response: ServerResponse,
	status: number,
	body = "",
	headers: Record<string, string> = {},
) {
	response.writeHead(status, {
		"content-type": "application/xml; charset=utf-8",
		...headers,
	});
	response.end(body);
}

function multistatus(responses: string[]): string {
	return `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${responses.join("")}</d:multistatus>`;
}

function responseOf(href: string, props: string): string {
	return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
}

/** Starts the server on a random local port. */
export async function startFakeCaldav(
	options: FakeCaldavOptions,
): Promise<FakeCaldav> {
	const calendars = options.calendars ?? [
		{ name: "home", displayName: "Home" },
	];
	const objects = new Map<string, StoredObject>();
	const requests: RecordedRequest[] = [];
	let counter = 0;
	const newEtag = () => `"etag-${++counter}"`;
	// Every change of an object, numbered: a sync token names the last number its client has seen.
	const changes: { seq: number; path: string; deleted: boolean }[] = [];
	let seq = 0;
	const record = (path: string, deleted: boolean) => {
		changes.push({ seq: ++seq, path, deleted });
	};
	let syncReports = 0;
	const principal = `${BASE_PATH}/principals/${options.username}/`;
	const home = `${BASE_PATH}/calendars/${options.username}/`;

	const server: Server = createServer(async (request, response) => {
		const body = await readBody(request);
		const path = (request.url ?? "/").split("?")[0]!;
		requests.push({
			method: request.method ?? "GET",
			path,
			headers: request.headers,
			body,
		});
		if (
			!basicOk(
				request.headers.authorization,
				options.username,
				options.password,
			)
		) {
			send(response, 401, "", { "www-authenticate": 'Basic realm="fake"' });
			return;
		}
		const method = request.method ?? "GET";
		if (method === "PROPFIND") {
			if (path === "/" || path === BASE_PATH || path === `${BASE_PATH}/`) {
				send(
					response,
					207,
					multistatus([
						responseOf(
							path,
							`<d:current-user-principal><d:href>${principal}</d:href></d:current-user-principal>`,
						),
					]),
				);
				return;
			}
			if (path === principal) {
				send(
					response,
					207,
					multistatus([
						responseOf(
							path,
							`<c:calendar-home-set><d:href>${home}</d:href></c:calendar-home-set>`,
						),
					]),
				);
				return;
			}
			if (path === home) {
				const entries = [
					responseOf(home, "<d:resourcetype><d:collection/></d:resourcetype>"),
					...calendars.map((calendar) =>
						responseOf(
							`${home}${calendar.name}/`,
							`<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${calendar.displayName}</d:displayname>${calendar.ctag === false ? "" : `<cs:getctag>ctag-${calendar.name}</cs:getctag>`}<c:supported-calendar-component-set>${(calendar.components ?? ["VEVENT"]).map((name) => `<c:comp name="${name}"/>`).join("")}</c:supported-calendar-component-set>`,
						),
					),
				];
				send(response, 207, multistatus(entries));
				return;
			}
			const object = objects.get(path);
			if (object !== undefined) {
				send(
					response,
					207,
					multistatus([
						responseOf(path, `<d:getetag>${object.etag}</d:getetag>`),
					]),
				);
				return;
			}
			if (path.startsWith(home) && path.endsWith("/") && path !== home) {
				// A calendar's members: the collection itself and each object with its ETag.
				const members = [...objects.entries()]
					.filter(
						([p]) => p.startsWith(path) && !p.slice(path.length).includes("/"),
					)
					.map(([p, o]) => responseOf(p, `<d:getetag>${o.etag}</d:getetag>`));
				send(
					response,
					207,
					multistatus([
						responseOf(
							path,
							"<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>",
						),
						...members,
					]),
				);
				return;
			}
			send(response, 404);
			return;
		}
		if (method === "REPORT") {
			if (options.syncCollection === false) {
				send(response, 501);
				return;
			}
			syncReports += 1;
			const token = /sync-token>([^<]*)</.exec(body)?.[1] ?? "";
			const since = token === "" ? 0 : Number(/sync-(\d+)$/.exec(token)?.[1]);
			if (token !== "" && (!Number.isFinite(since) || since > seq)) {
				send(
					response,
					403,
					'<?xml version="1.0" encoding="utf-8"?><d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>',
				);
				return;
			}
			const latest = new Map<string, { seq: number; deleted: boolean }>();
			if (token === "") {
				for (const objectPath of objects.keys()) {
					if (objectPath.startsWith(path)) {
						latest.set(objectPath, { seq: 0, deleted: false });
					}
				}
			}
			for (const change of changes) {
				if (change.seq > since && change.path.startsWith(path)) {
					latest.set(change.path, { seq: change.seq, deleted: change.deleted });
				}
			}
			const entries = [...latest.entries()].map(([p, change]) => {
				const object = objects.get(p);
				if (object === undefined || change.deleted) {
					return `<d:response><d:href>${p}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
				}
				return responseOf(p, `<d:getetag>${object.etag}</d:getetag>`);
			});
			send(
				response,
				207,
				multistatus(entries).replace(
					"</d:multistatus>",
					`<d:sync-token>sync-${seq}</d:sync-token></d:multistatus>`,
				),
			);
			return;
		}
		if (method === "PUT") {
			const existing = objects.get(path);
			const ifNoneMatch = request.headers["if-none-match"];
			const ifMatch = request.headers["if-match"];
			if (ifNoneMatch === "*" && existing !== undefined) {
				send(response, 412);
				return;
			}
			if (typeof ifMatch === "string") {
				if (existing === undefined) {
					send(response, 404);
					return;
				}
				if (ifMatch !== existing.etag) {
					send(response, 412);
					return;
				}
			}
			const etag = newEtag();
			objects.set(path, { etag, data: body });
			record(path, false);
			send(response, existing === undefined ? 201 : 204, "", { etag });
			return;
		}
		if (method === "DELETE") {
			const existing = objects.get(path);
			if (existing === undefined) {
				send(response, 404);
				return;
			}
			const ifMatch = request.headers["if-match"];
			if (typeof ifMatch === "string" && ifMatch !== existing.etag) {
				send(response, 412);
				return;
			}
			objects.delete(path);
			record(path, true);
			send(response, 204);
			return;
		}
		if (method === "GET") {
			const object = objects.get(path);
			if (object === undefined) {
				send(response, 404);
				return;
			}
			send(response, 200, object.data, { etag: object.etag });
			return;
		}
		send(response, 405);
	});
	// eslint-disable-next-line tingbok/no-bus-transport -- a test-only server on this machine, not the bus.
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	const url = `http://127.0.0.1:${port}`;
	return {
		url,
		calendarUrl: (name) => `${url}${home}${name}/`,
		objects,
		requests,
		externalWrite(path, data) {
			objects.set(path, { etag: newEtag(), data });
			record(path, false);
		},
		externalRemove(path) {
			objects.delete(path);
			record(path, true);
		},
		get syncReports() {
			return syncReports;
		},
		close: () =>
			new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			),
	};
}
