import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A message as a chat service got it. */
export type Posted = { path: string; body: Record<string, unknown> };

/** A service that takes chat messages, on this machine: it notes what is posted and answers what a test sets. */
export async function startChatService() {
	const posted: Posted[] = [];
	const answers: { status: number; headers?: Record<string, string> }[] = [];
	const server = createServer((request, response) => {
		let text = "";
		request.on("data", (chunk: Buffer) => (text += chunk.toString()));
		request.on("end", () => {
			posted.push({
				path: request.url!,
				body: JSON.parse(text) as Record<string, unknown>,
			});
			const { status, headers } = answers.shift() ?? { status: 200 };
			response.writeHead(status, headers).end(status === 204 ? "" : "ok");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		posted,
		/** The answers to the next messages; after them, and without any, every message is taken. */
		answers,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}
