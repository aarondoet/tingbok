import { describe, expect, it } from "vitest";
import {
	actingContext,
	type ActorRef,
	createActing,
} from "../runtime/acting.ts";
import { forActor, requireSystem } from "./acting.ts";
import { AccessDenied } from "./errors.ts";

const system: ActorRef = { kind: "system" };
const ada: ActorRef = { kind: "user", id: "ada" };

function setup() {
	const acting = createActing(system);
	const services = actingContext(acting, {
		system,
		anonymous: { kind: "anonymous" },
		user: async (id) => ({ kind: "user", id }),
	});
	return { acting, ctx: { ...services, actor: acting.current } };
}

describe("requireSystem", () => {
	it("lets the system pass and refuses everybody else, naming what was asked", () => {
		const { acting, ctx } = setup();
		expect(() => requireSystem(ctx, "sendMail")).not.toThrow();
		acting.run(ada, () => {
			expect(() => requireSystem(ctx, "sendMail")).toThrow(AccessDenied);
			expect(() => requireSystem(ctx, "sendMail")).toThrow(
				"sendMail needs the system level",
			);
		});
	});
});

describe("forActor", () => {
	it("runs a hook's code for the actor of its payload", async () => {
		const { ctx } = setup();
		const as = (actor: ActorRef) =>
			forActor(ctx, actor)(async () => ctx.actor());
		expect(await as(ada)).toEqual(ada);
		expect(await as(system)).toEqual(system);
		expect(await as({ kind: "anonymous" })).toEqual({ kind: "anonymous" });
		// A hook knows the id of an API key and not its scopes.
		expect(await as({ kind: "token", id: "key" })).toEqual({
			kind: "anonymous",
		});
		expect(await as({ kind: "user" })).toEqual({ kind: "anonymous" });
	});
});

describe("AccessDenied", () => {
	it("has a message for the developer by default", () => {
		const error = new AccessDenied();
		expect(error.name).toBe("AccessDenied");
		expect(error.message).toContain("may not do this");
	});
});
