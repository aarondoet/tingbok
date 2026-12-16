import { describe, expect, it, vi } from "vitest";
import {
	handleResolver,
	mineResolver,
	type People,
	personsOf,
} from "./assignees.ts";

const person = (personId: string, over: object = {}) => ({
	personId,
	archived: false,
	reminders: true,
	...over,
});

const persons: Record<string, ReturnType<typeof person>> = {
	"P-1": person("P-1"),
	"P-2": person("P-2", { archived: true }),
	"P-3": person("P-3", { reminders: false }),
};

const handles: Record<string, object> = {
	crew: {
		type: "people-group",
		groupId: "g",
		displayName: "Crew",
		reminders: true,
	},
	others: {
		type: "people-group",
		groupId: "h",
		displayName: "Others",
		reminders: true,
	},
	quiet: {
		type: "person",
		personId: "P-1",
		archived: false,
		reminders: false,
	},
};

const membersOf = vi.fn(async (groupId: string) =>
	groupId === "g"
		? ["P-1", "P-2", "P-3", "P-9"].map((personId) => ({ personId }))
		: [],
);

const people = {
	resolveHandle: async (handle: string) => handles[handle],
	membersOf,
	getPerson: async ({ personId }: { personId: string }) => persons[personId],
	personOfUser: async () => person("P-1"),
} as unknown as People;

describe("the persons behind handles", () => {
	const of = (names: string[], reminded: boolean) =>
		personsOf(people, handleResolver(people), names, { reminded });

	it("leaves out the archived, the gone and, for reminders, those who switched them off", async () => {
		await expect(of(["crew", "nobody"], false)).resolves.toEqual([
			"P-1",
			"P-3",
		]);
		await expect(of(["crew"], true)).resolves.toEqual(["P-1"]);
		await expect(of(["quiet"], true)).resolves.toEqual([]);
	});
});

describe("the todos that are a user's own", () => {
	it("asks for the members of a group once, and leaves out a group they are not in", async () => {
		membersOf.mockClear();
		const mine = mineResolver(people, handleResolver(people), { id: "u" });
		await expect(mine(["crew"])).resolves.toEqual({
			direct: false,
			groups: ["Crew"],
		});
		await expect(mine(["crew", "others"])).resolves.toEqual({
			direct: false,
			groups: ["Crew"],
		});
		await expect(mine(["others"])).resolves.toBeUndefined();
		expect(membersOf).toHaveBeenCalledTimes(2);
	});
});
