import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { startHeartbeat } from "./heartbeat.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function fakeSocket() {
	const socket = Object.assign(new EventEmitter(), {
		ping: vi.fn(),
		terminate: vi.fn(),
	});
	return { socket, ws: socket as unknown as WebSocket };
}

describe("the heartbeat of a socket", () => {
	it("pings and checks at every beat while the socket answers", async () => {
		const { socket, ws } = fakeSocket();
		const check = vi.fn(async () => undefined);
		startHeartbeat(ws, 1000, check);
		for (let beat = 1; beat <= 3; beat += 1) {
			await vi.advanceTimersByTimeAsync(1000);
			expect(socket.ping).toHaveBeenCalledTimes(beat);
			expect(check).toHaveBeenCalledTimes(beat);
			socket.emit("pong");
		}
		expect(socket.terminate).not.toHaveBeenCalled();
	});

	it("ends a socket that did not answer the last ping", async () => {
		const { socket, ws } = fakeSocket();
		const check = vi.fn(async () => undefined);
		startHeartbeat(ws, 1000, check);
		await vi.advanceTimersByTimeAsync(5000);
		expect(socket.terminate).toHaveBeenCalledOnce();
		expect(check).toHaveBeenCalledOnce();
	});

	it("beats no more once stopped, also when that happens during a check", async () => {
		const { socket, ws } = fakeSocket();
		const stop = startHeartbeat(ws, 1000, async () => stop());
		await vi.advanceTimersByTimeAsync(5000);
		expect(socket.ping).toHaveBeenCalledOnce();
		const other = fakeSocket();
		startHeartbeat(other.ws, 1000, async () => undefined)();
		await vi.advanceTimersByTimeAsync(5000);
		expect(other.socket.ping).not.toHaveBeenCalled();
	});
});
