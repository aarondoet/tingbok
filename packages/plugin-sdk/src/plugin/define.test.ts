import type { Component } from "svelte";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { ClientContext, ServerContext } from "./context.ts";
import type { AccessChecker } from "../syntax/types.ts";
import { defineClient, defineServer } from "./define.ts";

describe("defineServer and defineClient", () => {
	it("wrap the setup function and tag the entry", async () => {
		const server = defineServer((ctx) => {
			expectTypeOf(ctx).toExtend<ServerContext>();
			expectTypeOf<typeof ctx.access>().toExtend<AccessChecker>();
			expectTypeOf<typeof ctx.version>().toEqualTypeOf<string>();
		});
		const client = defineClient((ctx) => {
			expectTypeOf(ctx).toEqualTypeOf<ClientContext>();
		});
		expect(server.kind).toBe("server");
		expect(client.kind).toBe("client");
		expect(await server.setup({} as ServerContext)).toBeUndefined();
		expect(await client.setup({} as ClientContext)).toBeUndefined();
	});

	it("returns the plugin's exports from setup", async () => {
		const exports = { CalendarPicker: (() => {}) as unknown as Component };
		const client = defineClient(() => exports as never);
		expect(await client.setup({} as ClientContext)).toBe(exports);
	});
});
