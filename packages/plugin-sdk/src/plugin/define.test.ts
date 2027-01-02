import type { Component } from "svelte";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { ClientContext, ServerContext } from "./context.ts";
import type { AccessChecker } from "../syntax/types.ts";
import type { OutboundPolicy } from "../outbound/policy.ts";
import { outboundAllowList } from "../outbound/allow-list.ts";
import type { ServerEntry } from "./define.ts";
import { defineClient } from "./define-client.ts";
import { defineServer } from "./define.ts";

describe("defineServer and defineClient", () => {
	it("wrap the setup function and tag the entry", async () => {
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				expectTypeOf(ctx).toExtend<ServerContext>();
				expectTypeOf<typeof ctx.access>().toExtend<AccessChecker>();
				expectTypeOf<typeof ctx.version>().toEqualTypeOf<string>();
			},
		});
		const client = defineClient((ctx) => {
			expectTypeOf(ctx).toEqualTypeOf<ClientContext>();
		});
		expect(server.kind).toBe("server");
		expect(client.kind).toBe("client");
		expect(await server.setup({} as never)).toBeUndefined();
		expect(await client.setup({} as ClientContext)).toBeUndefined();
	});

	it("returns the plugin's exports from setup", async () => {
		const exports = { CalendarPicker: (() => {}) as unknown as Component };
		const client = defineClient(() => exports as never);
		expect(await client.setup({} as ClientContext)).toBe(exports);
	});
});

describe("defineServer pages", () => {
	it("keeps the page loads of the declared actions", () => {
		const action = { input: {} as never, output: {} as never };
		const server = defineServer({
			manifest: {},
			actions: { query: action as never },
			pages: { "/": { load: "query" } },
			setup: () => undefined,
		});
		expect(server.pages).toEqual({ "/": { load: "query" } });
		expect(
			defineServer({ manifest: {}, actions: {}, setup: () => undefined }).pages,
		).toEqual({});
	});

	it("refuses a page that loads an action the entry does not declare", () => {
		expect(() =>
			defineServer({
				manifest: {},
				actions: {},
				pages: { "/": { load: "query" } } as never,
				setup: () => undefined,
			}),
		).toThrow("The page / loads query, which is not a declared action");
		expect(() =>
			defineServer({
				manifest: {},
				actions: { query: { input: {}, output: {} } as never },
				pages: { "/": { load: "query", initial: "filters" } } as never,
				setup: () => undefined,
			}),
		).toThrow("The page / loads filters, which is not a declared action");
	});
});

describe("ctx.env", () => {
	it("is typed by the output of each schema in the manifest's env and secrets", () => {
		const declaration = {
			env: {
				LIMIT: v.optional(v.pipe(v.string(), v.transform(Number), v.integer())),
				ALLOW_PRIVATE: outboundAllowList,
			},
			secrets: { TOKEN: v.pipe(v.string(), v.minLength(20)) },
		};
		const server = defineServer({
			manifest: declaration,
			actions: {},
			setup: (ctx) => {
				expectTypeOf(ctx.env.LIMIT).toEqualTypeOf<number | undefined>();
				expectTypeOf(ctx.env.ALLOW_PRIVATE).toEqualTypeOf<OutboundPolicy>();
				expectTypeOf(ctx.env.TOKEN).toEqualTypeOf<string>();
				// @ts-expect-error a name the manifest does not declare is not in ctx.env
				void ctx.env.UNDECLARED;
			},
		});
		// The host holds every plugin's entry in one type, whatever its `env`.
		const held: ServerEntry<never, unknown> = server;
		expect(held.kind).toBe("server");
	});

	it("has no names when the manifest declares none", () => {
		defineServer({
			manifest: {},
			actions: {},
			setup: (ctx) => {
				// @ts-expect-error a manifest without variables gives ctx.env no names
				void ctx.env.ANYTHING;
			},
		});
	});
});

describe("ctx.settings", () => {
	it("is typed by the schemas of the manifest, with their defaults", () => {
		defineServer({
			manifest: {
				settings: {
					global: v.object({
						url: v.optional(v.string()),
						limit: v.optional(v.number(), 5),
					}),
				},
			},
			actions: {},
			setup: ({ settings }) => {
				expectTypeOf(settings.global.get).returns.resolves.toEqualTypeOf<{
					url?: string | undefined;
					limit: number;
				}>();
				// Nothing is known about a scope the manifest does not declare.
				expectTypeOf(settings.type("t-1").get).returns.resolves.toEqualTypeOf<
					Record<string, unknown>
				>();
			},
		});
	});
});
