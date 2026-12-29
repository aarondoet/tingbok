import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A timestamp service (RFC 3161) on this machine: `answer` makes the answer to a request. Like most of them, it speaks
 * plain HTTP.
 */
export async function startTimestampServer(
	answer: (query: Uint8Array) => Uint8Array,
	{ port = 0 }: { port?: number } = {},
) {
	const asked: { authorization: string | undefined }[] = [];
	/** Runs before an answer; a failure of it is one of the service. */
	let before: () => Promise<void> = async () => undefined;
	const server = createServer((incoming, outgoing) => {
		const parts: Buffer[] = [];
		incoming.on("data", (part: Buffer) => parts.push(part));
		incoming.on("end", async () => {
			asked.push({ authorization: incoming.headers.authorization });
			try {
				await before();
			} catch {
				outgoing.writeHead(503).end();
				return;
			}
			outgoing
				.writeHead(200, { "content-type": "application/timestamp-reply" })
				.end(answer(Buffer.concat(parts)));
		});
	});
	await new Promise<void>((resolve) =>
		server.listen(port, "127.0.0.1", resolve),
	);
	const { port: chosen } = server.address() as AddressInfo;
	return {
		asked,
		url: `http://127.0.0.1:${chosen}/tsa`,
		onRequest(run: () => Promise<void> = async () => undefined) {
			before = run;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}
