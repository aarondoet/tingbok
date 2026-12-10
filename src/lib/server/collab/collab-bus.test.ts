import { describe, expect, it, vi } from "vitest";
import type { Bus, BusMessage } from "../bus/index.ts";
import {
	AWARENESS_PREFIX,
	createCollabBus,
	formatAwareness,
	parseCollabMessage,
} from "./collab-bus.ts";

const PROTOCOL = "0190a3f2-7c1e-7d4a-9b8e-1234567890ab";

describe("the payloads of the collab channel", () => {
	it("reads an update reference", () => {
		expect(parseCollabMessage(`${PROTOCOL}:42`)).toEqual({
			kind: "update",
			protocolId: PROTOCOL,
			updateId: 42,
		});
	});

	it("round-trips an awareness update through base64", () => {
		const update = Uint8Array.of(0, 255, 17);
		const payload = formatAwareness(PROTOCOL, update);
		expect(payload.startsWith(AWARENESS_PREFIX)).toBe(true);
		expect(parseCollabMessage(payload)).toEqual({
			kind: "awareness",
			protocolId: PROTOCOL,
			update,
		});
	});

	it("ignores payloads of neither kind", () => {
		expect(parseCollabMessage("no-colon")).toBeUndefined();
		expect(parseCollabMessage(`${PROTOCOL}:x1`)).toBeUndefined();
		expect(parseCollabMessage("awareness:no-colon")).toBeUndefined();
	});
});

describe("the collaboration layer over the bus", () => {
	function fakeBus() {
		const handlers: ((message: BusMessage) => void)[] = [];
		const unsubscribe = vi.fn();
		const bus = {
			publishNow: vi.fn(async () => undefined),
			subscribe: vi.fn(
				(_channel: string, handler: (message: BusMessage) => void) => {
					handlers.push(handler);
					return unsubscribe;
				},
			),
		};
		return { bus, handlers, unsubscribe };
	}

	it("relays an awareness update on the collab channel without a transaction", async () => {
		const { bus } = fakeBus();
		const layer = createCollabBus(bus as unknown as Bus);
		await layer.relayAwareness(PROTOCOL, Uint8Array.of(9));
		expect(bus.publishNow).toHaveBeenCalledWith(
			"collab",
			formatAwareness(PROTOCOL, Uint8Array.of(9)),
		);
	});

	it("delivers the parsed messages of the other instances and ignores its own", () => {
		const { bus, handlers, unsubscribe } = fakeBus();
		const layer = createCollabBus(bus as unknown as Bus);
		const heard: unknown[] = [];
		const stop = layer.subscribe((message) => heard.push(message));
		expect(bus.subscribe).toHaveBeenCalledWith("collab", expect.any(Function), {
			ignoreOwn: true,
		});
		const base = { channel: "collab" as const, origin: "other", own: false };
		handlers[0]!({ ...base, payload: `${PROTOCOL}:7` });
		handlers[0]!({ ...base, payload: "garbage" });
		expect(heard).toEqual([
			{ kind: "update", protocolId: PROTOCOL, updateId: 7 },
		]);
		stop();
		expect(unsubscribe).toHaveBeenCalled();
	});
});
