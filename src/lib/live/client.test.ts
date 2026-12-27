import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ASK_AGAIN_MS,
	CONNECT_TIMEOUT_MS,
	LiveClient,
	type LiveSocket,
} from "./client.ts";

const TOPIC = "acme:polls/poll";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

class FakeSocket implements LiveSocket {
	readyState: 0 | 1 | 2 | 3 = 0;
	sent: unknown[] = [];
	onopen: LiveSocket["onopen"] = null;
	onmessage: LiveSocket["onmessage"] = null;
	onclose: LiveSocket["onclose"] = null;
	send(data: unknown) {
		this.sent.push(JSON.parse(data as string));
	}
	close() {
		this.readyState = 3;
		this.onclose!(undefined as never);
	}
	opens() {
		this.readyState = 1;
		this.onopen!(undefined as never);
	}
	says(type: string, id: number, more = {}) {
		this.onmessage!({ data: JSON.stringify({ type, id, ...more }) });
	}
}

function setup() {
	const sockets: FakeSocket[] = [];
	const client = new LiveClient({
		open: () => {
			sockets.push(new FakeSocket());
			return sockets.at(-1)!;
		},
		random: () => 0.5,
	});
	const listen = (id: string) => {
		const listener = { changed: vi.fn(), connected: vi.fn() };
		return { ...listener, stop: client.follow(TOPIC, { id }, listener) };
	};
	return { sockets, listen, last: () => sockets.at(-1)! };
}

const subscribe = (id: number, of: string) => ({
	type: "subscribe",
	id,
	topic: TOPIC,
	params: { id: of },
});

describe("the page's live connection", () => {
	it("opens one socket for all listeners and says what they listen to", () => {
		const { sockets, listen, last } = setup();
		listen("a");
		listen("b");
		expect(sockets).toHaveLength(1);
		expect(last().sent).toEqual([]);
		last().opens();
		listen("c");
		expect(last().sent).toEqual([
			subscribe(1, "a"),
			subscribe(2, "b"),
			subscribe(3, "c"),
		]);
	});

	it("tells the listener of a change, and that it listens from now on", () => {
		const { listen, last } = setup();
		const a = listen("a");
		const b = listen("b");
		last().opens();
		last().says("ready", 1);
		expect(a.connected).toHaveBeenCalledExactlyOnceWith(true);
		expect(a.changed).toHaveBeenCalledOnce();
		last().says("changed", 1);
		expect(a.changed).toHaveBeenCalledTimes(2);
		expect(a.connected).toHaveBeenCalledOnce();
		expect(b.changed).not.toHaveBeenCalled();
	});

	it("stops, and ignores what still arrives for it", () => {
		const { listen, last } = setup();
		const early = listen("a");
		early.stop();
		const b = listen("b");
		last().opens();
		expect(last().sent).toEqual([subscribe(2, "b")]);
		b.stop();
		b.stop();
		expect(last().sent.slice(1)).toEqual([{ type: "unsubscribe", id: 2 }]);
		last().says("changed", 2);
		expect(b.changed).not.toHaveBeenCalled();
	});

	it("connects again after a drop, each time a little later, and says again what it listens to", async () => {
		const { sockets, listen, last } = setup();
		const a = listen("a");
		last().opens();
		last().says("ready", 1);
		last().close();
		expect(a.connected).toHaveBeenLastCalledWith(false);
		// Half of 0.5 s, then half of 1 s, since the second attempt fails.
		await vi.advanceTimersByTimeAsync(250);
		expect(sockets).toHaveLength(2);
		last().close();
		await vi.advanceTimersByTimeAsync(499);
		const b = listen("b");
		expect(sockets).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(sockets).toHaveLength(3);
		last().opens();
		expect(last().sent).toEqual([subscribe(1, "a"), subscribe(2, "b")]);
		last().says("ready", 2);
		expect(b.connected).toHaveBeenLastCalledWith(true);
		last().close();
		await vi.advanceTimersByTimeAsync(250);
		expect(sockets).toHaveLength(4);
	});

	it("gives up an attempt that does not open in time", async () => {
		const { sockets, listen } = setup();
		listen("a");
		await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 250);
		expect(sockets).toHaveLength(2);
	});

	it("does not connect again while nobody listens, and does for the next listener", async () => {
		const { sockets, listen, last } = setup();
		const a = listen("a");
		last().opens();
		a.stop();
		last().close();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(sockets).toHaveLength(1);
		const b = listen("b");
		expect(sockets).toHaveLength(2);
		last().close();
		b.stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(sockets).toHaveLength(2);
	});

	it("leaves a topic that is refused, and asks again when only the plugin failed", async () => {
		const { listen, last } = setup();
		const a = listen("a");
		const b = listen("b");
		const c = listen("c");
		last().opens();
		last().says("refused", 1, { retry: false });
		last().says("refused", 2, { retry: true });
		last().says("refused", 3, { retry: true });
		expect(a.connected).toHaveBeenLastCalledWith(false);
		c.stop();
		last().sent = [];
		await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 2);
		expect(last().sent).toEqual([subscribe(4, "b")]);
		last().says("ready", 4);
		expect(b.connected).toHaveBeenLastCalledWith(true);
		b.stop();
		expect(last().sent.at(-1)).toEqual({ type: "unsubscribe", id: 4 });
	});

	it("opens the browser's WebSocket to this site by default", () => {
		const opened: string[] = [];
		vi.stubGlobal("location", { href: "https://tingbok.example/protocols/x" });
		vi.stubGlobal(
			"WebSocket",
			class {
				constructor(url: URL) {
					opened.push(url.href);
				}
			},
		);
		new LiveClient().follow(
			TOPIC,
			{},
			{
				changed: vi.fn(),
				connected: vi.fn(),
			},
		);
		expect(opened).toEqual(["wss://tingbok.example/live"]);
	});
});
