import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { attendeesOf } from "./list.ts";
import { type People, resolveEntry, resolveList } from "./service.ts";

const tree = (...children: unknown[]) =>
	({ type: "root", children }) as unknown as SyntaxRoot;

const people = (
	records: Record<
		string,
		{
			personId: string;
			displayName: string;
			kind: "member" | "guest" | "contact";
		}
	>,
	groups: string[] = [],
): People =>
	({
		getPerson: (async ({ personId }: { personId: string }) =>
			Object.values(records).find(
				(record) => record.personId === personId,
			)) as never,
		resolveHandle: async (handle: string) => {
			if (groups.includes(handle)) {
				return { type: "people-group" } as never;
			}
			const record = records[handle];
			return record ? ({ type: "person", ...record } as never) : undefined;
		},
		createGuest: async () => ({ personId: "P-0" }),
		listPeople: async () => [],
	}) as never;

const anna = { personId: "P-1", displayName: "Anna", kind: "member" as const };
const max = { personId: "P-2", displayName: "Max", kind: "guest" as const };

describe("attendeesOf", () => {
	it("reads the attendees list of the leading YAML node", () => {
		expect(
			attendeesOf(tree({ type: "yaml", value: "attendees:\n  - anna\n" })),
		).toEqual(["anna"]);
	});

	it("reads nothing from a tree without a leading YAML node, malformed YAML, or a list that is not one", () => {
		expect(attendeesOf(tree({ type: "paragraph" }))).toEqual([]);
		expect(attendeesOf(tree({ type: "yaml", value: 3 }))).toEqual([]);
		expect(attendeesOf(tree({ type: "yaml", value: "attendees: [" }))).toEqual(
			[],
		);
		expect(attendeesOf(tree({ type: "yaml", value: "- a\n- b" }))).toEqual([]);
		expect(
			attendeesOf(tree({ type: "yaml", value: "attendees: anna" })),
		).toEqual([]);
		expect(attendeesOf(tree())).toEqual([]);
	});
});

describe("resolveEntry", () => {
	const registry = people({ anna, max }, ["executive"]);

	it("resolves a handle, a person entry with its window, and a guest by id", async () => {
		expect(await resolveEntry("anna", registry)).toEqual({ ...anna });
		expect(
			await resolveEntry(
				{ person: "anna", from: "18:30", until: "20:00", role: "chair" },
				registry,
			),
		).toEqual({ ...anna, from: "18:30", until: "20:00", role: "chair" });
		expect(await resolveEntry({ guest: "Max", id: "P-2" }, registry)).toEqual({
			...max,
		});
	});

	it("resolves a person given by id, and skips what names nobody", async () => {
		expect(await resolveEntry({ person: "P-1" }, registry)).toEqual({
			...anna,
		});
		expect(await resolveEntry({ person: "P-9" }, registry)).toBeUndefined();
		expect(await resolveEntry("executive", registry)).toBeUndefined();
		expect(await resolveEntry("nobody", registry)).toBeUndefined();
		expect(await resolveEntry({ guest: "Max" }, registry)).toBeUndefined();
		expect(
			await resolveEntry({ guest: "Max", id: "P-9" }, registry),
		).toBeUndefined();
		expect(await resolveEntry(42, registry)).toBeUndefined();
	});

	it("resolves a list in order and leaves out the entries that name nobody", async () => {
		expect(
			await resolveList(
				["anna", "nobody", { guest: "Max", id: "P-2" }],
				registry,
			),
		).toEqual([{ ...anna }, { ...max }]);
	});
});
