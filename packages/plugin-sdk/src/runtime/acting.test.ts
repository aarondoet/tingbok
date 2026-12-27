import { setImmediate as tick } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { actingContext, type ActorRef, createActing } from "./acting.ts";

const system: ActorRef = { kind: "system" };
const anonymous: ActorRef = { kind: "anonymous" };
const user = (id: string): ActorRef => ({ kind: "user", id });

function setup() {
	const acting = createActing(system);
	const ctx = actingContext(acting, {
		system,
		anonymous,
		user: async (id) => (id === "gone" ? undefined : user(id)),
	});
	const seen = async () => {
		await tick();
		return acting.current();
	};
	return { acting, ctx, seen };
}

describe("createActing", () => {
	it("is the system outside of any call", () => {
		expect(setup().acting.current()).toEqual(system);
	});

	it("keeps the actors of calls that run at the same time apart", async () => {
		const { acting, seen } = setup();
		const ids = Array.from({ length: 20 }, (_, i) => `u${i}`);
		const found = await Promise.all(
			ids.map((id) =>
				acting.run(user(id), async () => {
					await seen();
					return seen();
				}),
			),
		);
		expect(found).toEqual(ids.map(user));
		expect(acting.current()).toEqual(system);
	});
});

describe("bind", () => {
	it("keeps the actor of a callback that other code calls later", async () => {
		const { acting, seen } = setup();
		const callback = acting.run(user("ada"), () => acting.bind(seen));
		expect(await callback()).toEqual(user("ada"));
		expect(await acting.asSystem(callback)).toEqual(user("ada"));
		expect(await acting.run(user("bob"), callback)).toEqual(user("ada"));
	});
});

describe("actingContext", () => {
	it("changes to the system or to a visitor for one function only", async () => {
		const { acting, ctx, seen } = setup();
		await acting.run(user("ada"), async () => {
			expect(await ctx.asSystem(seen)).toEqual(system);
			expect(await ctx.asAnonymous(seen)).toEqual(anonymous);
			expect(await seen()).toEqual(user("ada"));
		});
	});

	it("goes back to the caller when the function throws", async () => {
		const { acting, ctx, seen } = setup();
		await acting.run(user("ada"), async () => {
			await expect(
				ctx.asSystem(async () => {
					await tick();
					throw new Error("broken");
				}),
			).rejects.toThrow("broken");
			expect(await seen()).toEqual(user("ada"));
		});
	});

	it("lets the system act as a user, and as a visitor when the account has no access", async () => {
		const { ctx, seen } = setup();
		expect(await ctx.asUser("ada", seen)).toEqual(user("ada"));
		expect(await ctx.asUser("gone", seen)).toEqual(anonymous);
	});

	it("refuses to let a caller act as somebody else, unless the plugin asks for the system first", async () => {
		const { acting, ctx, seen } = setup();
		for (const caller of [
			user("ada"),
			anonymous,
			{ kind: "token", id: "key" } as const,
		]) {
			await acting.run(caller, async () => {
				await expect(ctx.asUser("bob", seen)).rejects.toThrow(
					"asUser needs the system level",
				);
				expect(await ctx.asSystem(() => ctx.asUser("bob", seen))).toEqual(
					user("bob"),
				);
			});
		}
		await acting.run(user("ada"), async () => {
			expect(await ctx.asUser("ada", seen)).toEqual(user("ada"));
		});
	});
});
