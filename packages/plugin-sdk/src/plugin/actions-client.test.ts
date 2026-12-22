import { describe, expect, it, vi } from "vitest";
import { defineServer } from "./define.ts";
import { createActionsClient } from "./actions-client.ts";

describe("createActionsClient", () => {
	it("turns each property into a call of that action on the plugin", async () => {
		const call = vi.fn(async () => "done");
		const client = createActionsClient(
			"builtin:demo" as never,
			call,
		) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
		await expect(client.echo!({ text: "hi" })).resolves.toBe("done");
		expect(call).toHaveBeenCalledWith("builtin:demo", "echo", { text: "hi" });
	});

	it("is not a thenable, so awaiting it does not call an action", async () => {
		const call = vi.fn(async () => undefined);
		const client = createActionsClient("builtin:demo" as never, call);
		expect((client as { then?: unknown }).then).toBeUndefined();
		await expect(Promise.resolve(client)).resolves.toBe(client);
		expect(call).not.toHaveBeenCalled();
	});

	it("ignores symbol properties", () => {
		const client = createActionsClient("builtin:demo" as never, vi.fn());
		expect(
			(client as unknown as Record<symbol, unknown>)[Symbol.iterator],
		).toBeUndefined();
	});
});

describe("defineServer forms", () => {
	it("takes no actions when it declares none", () => {
		const entry = defineServer({ manifest: {}, actions: {}, setup: () => {} });
		expect(entry).toMatchObject({ kind: "server", actions: {} });
		expect(typeof entry.setup).toBe("function");
	});

	it("takes the declared actions with the setup", () => {
		const actions = { ping: { input: undefined as never } };
		const setup = () => {};
		const entry = defineServer({
			manifest: {},
			actions: actions as never,
			setup,
		});
		expect(entry).toEqual({ kind: "server", actions, pages: {}, setup });
	});
});
