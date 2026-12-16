import { describe, expect, it } from "vitest";
import type { People } from "./assignees.ts";
import { filterTodos, rightsFor, type VisibleTodo } from "./query.ts";

describe("the rights of a reader", () => {
	it("grant nothing for a protocol that was not asked about", async () => {
		const rights = await rightsFor(
			{ canRead: async () => true, canReadInternal: async () => true },
			{ kind: "system" },
			["a"],
		);
		expect(rights("a")).toEqual({ read: true, internal: true });
		expect(rights("b")).toEqual({ read: false, internal: false });
	});
});

describe("the assignee filter", () => {
	it("matches a group's members by their handles, and skips a member without one", async () => {
		const people = {
			resolveHandle: async () => ({ type: "people-group", groupId: "g" }),
			membersOf: async () => [{ personId: "P-1" }, { personId: "P-2" }],
			getPerson: async ({ personId }: { personId: string }) =>
				personId === "P-1" ? { handle: "Anna" } : {},
		} as unknown as People;
		const todo = (handle: string) =>
			({
				stored: { todo: { typeId: "board" } },
				view: { state: { status: "open", assignees: [handle], tags: [] } },
			}) as unknown as VisibleTodo;
		const found = await filterTodos(
			[todo("anna"), todo("ben")],
			{ assignee: ["crew"] },
			people,
		);
		expect(found.map((entry) => entry.view.state.assignees)).toEqual([
			["anna"],
		]);
	});
});
