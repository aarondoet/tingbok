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
			send(response, 404);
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
		},
		externalRemove(path) {
			objects.delete(path);
		},
		close: () =>
			new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			),
	};
}
