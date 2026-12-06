import { createServer, connect, type Server, type Socket } from "node:net";

/**
 * A TCP proxy in front of a server, for tests that need a connection to fail in ways the server
 * does not announce: `blackhole()` silently drops everything in both directions while keeping the
 * sockets open (a dead network path), `reset()` destroys every connection.
 */
export type TcpProxy = {
	port: number;
	blackhole(): void;
	restore(): void;
	reset(): void;
	close(): Promise<void>;
};

export async function startTcpProxy(
	target: { host: string; port: number },
	host = "127.0.0.1",
): Promise<TcpProxy> {
	const sockets = new Set<Socket>();
	let dropping = false;
	const server: Server = createServer((client) => {
		const upstream = connect(target.port, target.host);
		sockets.add(client).add(upstream);
		const forward = (from: Socket, to: Socket) => {
			from.on("data", (chunk) => {
				if (!dropping) to.write(chunk);
			});
			from.on("close", () => to.destroy());
			from.on("error", () => to.destroy());
		};
		forward(client, upstream);
		forward(upstream, client);
	});
	await new Promise<void>((resolve) => server.listen(0, host, resolve));
	const { port } = server.address() as { port: number };
	const reset = () => {
		for (const socket of sockets) socket.destroy();
		sockets.clear();
	};
	return {
		port,
		blackhole: () => void (dropping = true),
		restore: () => void (dropping = false),
		reset,
		close: () =>
			new Promise<void>((resolve) => {
				reset();
				server.close(() => resolve());
			}),
	};
}
