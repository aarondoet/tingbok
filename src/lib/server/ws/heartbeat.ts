/**
 * The heartbeat of one WebSocket: a ping, then `check`. A socket that has not answered the last ping is dead and is
 * ended. Each beat schedules the next one, so a connection never has two; the timer belongs to this connection only
 * and holds no shared state. `check` ends the connection itself when it finds a reason, and never rejects.
 */
import type { WebSocket } from "ws";

export function startHeartbeat(
	socket: WebSocket,
	everyMs: number,
	check: () => Promise<void>,
): () => void {
	let alive = true;
	let stopped = false;
	let timer: ReturnType<typeof setTimeout>;
	socket.on("pong", () => {
		alive = true;
	});
	const schedule = () => {
		if (!stopped) timer = setTimeout(() => void beat(), everyMs);
	};
	async function beat(): Promise<void> {
		if (!alive) {
			socket.terminate();
			return;
		}
		alive = false;
		socket.ping();
		await check();
		schedule();
	}
	schedule();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}
