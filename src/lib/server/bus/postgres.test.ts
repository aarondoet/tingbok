import { expect, it, vi } from "vitest";
import { createPostgresBus } from "./postgres.ts";

/** What the driver was given with the last LISTEN, whose callbacks report the state of the connection. */
let onListening: () => void;
let onError: (error: Error) => void;

vi.mock("postgres", () => ({
	default: () => ({
		listen: async (
			_channel: string,
			_receive: (payload: string) => void,
			listening: () => void = () => undefined,
			error: (error: Error) => void = () => undefined,
		) => {
			onListening = listening;
			onError = error;
			listening();
		},
		end: async () => undefined,
	}),
}));

// The integration tests break a real connection; whether an attempt to reconnect fails there is a matter of timing.
it("logs a lost connection once, however many attempts to reconnect fail, and again after a reconnect", async () => {
	const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
	const bus = await createPostgresBus(
		{
			instanceId: "instance",
			connection: {} as never,
			heartbeatIntervalSeconds: 60,
			heartbeatTimeoutSeconds: 120,
			queueUsageWarn: 0.5,
		},
		{ database: {} as never, log },
	);
	expect(bus.health().state).toBe("connected");

	const lost = new Error("connection closed");
	onError(lost);
	expect(bus.health().state).toBe("disconnected");
	onError(new Error("connection refused"));
	onError(new Error("connection refused"));
	expect(bus.health().state).toBe("disconnected");
	const message = "The bus lost its connection; it is opened again";
	expect(log.warn.mock.calls).toEqual([[{ err: lost }, message]]);

	onListening();
	expect(bus.health()).toMatchObject({ state: "connected", reconnects: 1 });
	onError(lost);
	expect(log.warn).toHaveBeenCalledTimes(2);
	await bus.close();
});
