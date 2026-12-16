import { describe, expect, it } from "vitest";
import { carryCandidates, carryLines } from "./carry.ts";
import type { VisibleTodo } from "./query.ts";

const todo = (id: string, access: string, appearances: object[] = []) =>
	({
		stored: { todo: { id, typeId: "board", access }, appearances },
		view: {
			state: { status: "open" },
			occurrences: [{ startsAt: "2026-01-01" }],
		},
	}) as unknown as VisibleTodo;

describe("what a protocol can take over", () => {
	it("still offers a todo that the protocol only refers to", () => {
		const found = carryCandidates(
			[
				todo("T-1", "public", [{ protocolId: "p", kind: "reference" }]),
				todo("T-2", "public", [{ protocolId: "p", kind: "occurrence" }]),
			],
			{ id: "p", typeId: "board", startsAt: "2026-02-01" },
			["open"],
		);
		expect(found.map((entry) => entry.stored.todo.id)).toEqual(["T-1"]);
	});

	it("marks an internal todo in a public item, and only there", () => {
		const todos = [todo("T-1", "internal"), todo("T-2", "public")];
		expect(carryLines(todos, { internal: false })).toBe(
			"- [ ] {#T-1 internal}\n- [ ] {#T-2}",
		);
		expect(carryLines(todos, { internal: true })).toBe(
			"- [ ] {#T-1}\n- [ ] {#T-2}",
		);
	});
});
