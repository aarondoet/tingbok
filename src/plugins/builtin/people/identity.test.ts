import { describe, expect, it, vi } from "vitest";
import { guestAssign } from "./identity.ts";

describe("the guest assign of namespace P", () => {
	it("creates a guest for a named entry without an id, and gives no id to anything else", async () => {
		const createGuest = vi.fn(async () => ({ personId: "P-77" }));
		const assign = guestAssign(createGuest);

		expect(
			await assign({
				kind: "entry",
				key: "attendees",
				entry: { guest: "Max" },
			} as never),
		).toBe("P-77");
		expect(createGuest).toHaveBeenCalledWith({ displayName: "Max" });
		expect(createGuest).toHaveBeenCalledTimes(1);

		// An entry that has its id, that names a person, or that is a block is not a guest to create.
		expect(
			await assign({
				kind: "entry",
				key: "attendees",
				entry: { guest: "Max", id: "P-1" },
			} as never),
		).toBeUndefined();
		expect(
			await assign({
				kind: "entry",
				key: "attendees",
				entry: { person: "anna" },
			} as never),
		).toBeUndefined();
		expect(
			await assign({
				kind: "entry",
				key: "attendees",
				entry: { guest: 3 },
			} as never),
		).toBeUndefined();
		expect(
			await assign({ kind: "block", key: "attendees" } as never),
		).toBeUndefined();
		expect(createGuest).toHaveBeenCalledTimes(1);
	});
});
