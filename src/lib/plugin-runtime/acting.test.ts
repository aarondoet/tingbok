import { describe, expect, it } from "vitest";
import type { CurrentGroups } from "../server/auth/groups.ts";
import { acting, userActor } from "./acting.ts";

describe("the actor of this instance", () => {
	it("is the system outside of a call", () => {
		expect(acting.current()).toEqual({ kind: "system" });
	});
});

describe("userActor", () => {
	const groups = (current: CurrentGroups) => ({ current: async () => current });

	it("is the user with their current groups", async () => {
		const held = new Set(["board"]);
		await expect(
			userActor(groups({ kind: "groups", groups: held }), "ada"),
		).resolves.toEqual({ kind: "user", id: "ada", groups: held });
	});

	it("is nobody once the user's access has ended", async () => {
		await expect(
			userActor(groups({ kind: "ended", reason: "expired" }), "ada"),
		).resolves.toBeUndefined();
	});
});
