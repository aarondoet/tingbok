/*
 * The declared actions of a server entry type the client and the definitions (the generated declarations
 * do the same augmentation for every configured plugin).
 */
import {
	type ActionsOfEntry,
	createActionsClient,
	defineServer,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";

const demo = defineServer({
	manifest: {},
	actions: {
		echo: {
			input: v.object({ text: v.string() }),
			output: v.object({ text: v.string() }),
		},
		ping: { input: v.optional(v.number()) },
	},
	setup: (ctx) => {
		ctx.actions.define("echo", {
			input: v.object({ text: v.string() }),
			output: v.object({ text: v.string() }),
			permission: "core:session.manage",
			handler: async (input) => {
				expectTypeOf(input).toEqualTypeOf<{ text: string }>();
				return { text: input.text };
			},
		});
		// @ts-expect-error -- a name the entry does not declare
		ctx.actions.define("unknown", {
			input: v.object({}),
			permission: "core:session.manage",
			handler: async () => undefined,
		});
		ctx.actions.define("ping", {
			input: v.optional(v.number()),
			permission: "core:session.manage",
			handler: async () => undefined,
		});
	},
});

declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"builtin:demo": ActionsOfEntry<typeof demo>;
	}
}

describe("declared actions", () => {
	it("types the client by the declared input and output schemas", async () => {
		const client = createActionsClient(
			"builtin:demo",
			async (_plugin, name, input) => ({
				name,
				input,
			}),
		);
		expectTypeOf(client.echo).parameter(0).toEqualTypeOf<{ text: string }>();
		expectTypeOf(client.echo).returns.resolves.toEqualTypeOf<{
			text: string;
		}>();
		expectTypeOf(client.ping).parameter(0).toEqualTypeOf<number | undefined>();
		// @ts-expect-error -- not a declared action
		void client.unknown;
		expect(await client.echo({ text: "hi" })).toEqual({
			name: "echo",
			input: { text: "hi" },
		});
	});

	it("keeps the server entry's own type of the actions", () => {
		expectTypeOf(demo.actions).toHaveProperty("echo");
		expectTypeOf(demo.actions).not.toHaveProperty("unknown");
	});
});
