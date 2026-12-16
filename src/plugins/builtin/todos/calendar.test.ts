import { describe, expect, it, vi } from "vitest";
import type { People } from "./assignees.ts";
import { syncDeadline } from "./calendar.ts";
import type { Stored } from "./service.ts";

describe("the deadline event of a todo without a text", () => {
	it("is named by its number", async () => {
		const upsertEvent = vi.fn();
		const people = {
			resolveHandle: async () => ({
				type: "person",
				personId: "P-1",
				archived: false,
				reminders: true,
			}),
			getPerson: async () => ({ personId: "P-1", archived: false }),
			userIdOf: async () => "u-1",
		} as unknown as People;
		await syncDeadline(
			{
				calendar: { upsertEvent } as never,
				people,
				baseUrl: "https://example.org",
			},
			"T-1",
			{
				todo: {
					typeId: "board",
					status: "open",
					due: "2026-03-02",
					body: "",
					assignees: ["anna"],
				},
			} as unknown as Stored,
		);
		expect(upsertEvent.mock.calls[0]![0]).toMatchObject({ title: "T-1" });
	});
});
