import { describe, expect, it, vi } from "vitest";
import {
	type PeopleDirectory,
	parseTarget,
	planRecipients,
} from "./recipients.ts";

/** A people registry for the plan: two members, one of them without an address, an archived group. */
function people(overrides: Partial<PeopleDirectory> = {}): PeopleDirectory {
	return {
		resolveHandle: vi.fn(async (handle: string) => {
			if (handle === "ada")
				return { type: "person" as const, personId: "P-1", archived: false };
			if (handle === "old")
				return { type: "person" as const, personId: "P-9", archived: true };
			if (handle === "board")
				return {
					type: "people-group" as const,
					groupId: "G-1",
					archived: false,
				};
			if (handle === "closed")
				return {
					type: "people-group" as const,
					groupId: "G-2",
					archived: true,
				};
			return undefined;
		}),
		membersOf: vi.fn(async (groupId: string) =>
			groupId === "G-1" ? [{ personId: "P-1" }, { personId: "P-2" }] : [],
		),
		recipientsOf: vi.fn(async (refs: { personId: string }[]) => ({
			recipients: refs
				.filter((ref) => ref.personId !== "P-2")
				.map((ref) => ({
					personId: ref.personId,
					email: "Ada@Example.org",
					locale: "de",
				})),
			omitted: refs.filter((ref) => ref.personId === "P-2"),
		})),
		...overrides,
	};
}

describe("parseTarget", () => {
	it("reads an address and a handle, lower case", () => {
		expect(parseTarget(" Ada@Example.org ")).toEqual({
			kind: "address",
			address: "ada@example.org",
		});
		expect(parseTarget("@Ada.Lovelace")).toEqual({
			kind: "handle",
			handle: "ada.lovelace",
		});
	});

	it("refuses an empty handle, a bad handle and text that is no address", () => {
		expect(parseTarget("@")).toBeUndefined();
		expect(parseTarget("@-bad")).toBeUndefined();
		expect(parseTarget("not an address")).toBeUndefined();
		expect(parseTarget("a@b")).toBeUndefined();
	});
});

describe("planRecipients", () => {
	it("sends to an address with the entry's version and the default language", async () => {
		const plan = await planRecipients(
			[{ target: "Board@Example.org", access: "public" }],
			undefined,
			"en",
		);
		expect(plan).toEqual({
			recipients: [
				{ address: "board@example.org", locale: "en", access: "public" },
			],
			omitted: [],
		});
	});

	it("expands a person and a group through the people registry", async () => {
		const directory = people();
		const plan = await planRecipients(
			[
				{ target: "@ada", access: "public" },
				{ target: "@board", access: "internal" },
			],
			directory,
			"en",
		);
		expect(directory.recipientsOf).toHaveBeenCalledWith([{ personId: "P-1" }]);
		expect(directory.recipientsOf).toHaveBeenCalledWith([
			{ personId: "P-1" },
			{ personId: "P-2" },
		]);
		// The address is shared by both entries: the internal version wins, and the person is kept.
		expect(plan.recipients).toEqual([
			{
				address: "ada@example.org",
				locale: "de",
				access: "internal",
				personId: "P-1",
			},
		]);
		expect(plan.omitted).toEqual([
			{ target: "@board (P-2)", reason: "no-address" },
		]);
	});

	it("sends an address once, with the internal version when any entry asks for it", async () => {
		const plan = await planRecipients(
			[
				{ target: "x@example.org", access: "public" },
				{ target: "x@example.org", access: "internal" },
				{ target: "X@example.org", access: "public" },
			],
			undefined,
			"en",
		);
		expect(plan.recipients).toEqual([
			{ address: "x@example.org", locale: "en", access: "internal" },
		]);
	});

	it("leaves out what cannot be read, is unknown, archived or needs a missing registry", async () => {
		const plan = await planRecipients(
			[
				{ target: "nonsense", access: "public" },
				{ target: "@nobody", access: "public" },
				{ target: "@old", access: "public" },
				{ target: "@closed", access: "public" },
			],
			people(),
			"en",
		);
		expect(plan.recipients).toEqual([]);
		expect(plan.omitted).toEqual([
			{ target: "nonsense", reason: "invalid-target" },
			{ target: "@nobody", reason: "unknown-handle" },
			{ target: "@old", reason: "archived" },
			{ target: "@closed", reason: "archived" },
		]);
		const withoutRegistry = await planRecipients(
			[{ target: "@ada", access: "public" }],
			undefined,
			"en",
		);
		expect(withoutRegistry.omitted).toEqual([
			{ target: "@ada", reason: "people-unavailable" },
		]);
	});
});
