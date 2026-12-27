/** What the app's WebSocket servers (collaboration and the live channel) share of admitting a connection. */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const STATUS_TEXT = {
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	429: "Too Many Requests",
	500: "Internal Server Error",
} as const;

/** Answers an upgrade request with an HTTP status and closes the socket. */
export function refuse(socket: Duplex, status: keyof typeof STATUS_TEXT): void {
	socket.end(
		`HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
	);
}

/** The request's headers as a `Headers` object, for the session lookup. */
export function headersOf(req: IncomingMessage): Headers {
	return new Headers(req.headers as Record<string, string>);
}

/** Whether a page of another site asks: browsers always name the origin, and send the session along. */
export function isForeign(req: IncomingMessage, own: string): boolean {
	const { origin } = req.headers;
	return origin !== undefined && origin !== own;
}
