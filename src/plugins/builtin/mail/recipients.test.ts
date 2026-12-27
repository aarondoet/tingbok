import { describe, expect, it, vi } from "vitest";
import {
	handleWarnings,
	type PeopleDirectory,
	parseTarget,
	planRecipients,
	targetOfType,
} from "./recipients.ts";
import type { RecipientType } from "./types.ts";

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

/** What a plan reads: the people and the plugins' recipients, for one protocol. */
const ports = (
	directory?: PeopleDirectory,
	types: Partial<Record<string, RecipientType["resolve"]>> = {},
) => ({
	people: directory,
	types: (key: string) => {
		const resolve = types[key];
		return resolve && { resolve };
	},
	protocol: { protocolId: "p-1", typeId: "board" },
});

describe("the recipients of a plugin in a target", () => {
	it("are named by the plugin and the type, with an optional value", () => {
		expect(parseTarget(" example:board/office ")).toEqual({
			kind: "type",
			key: "example:board/office",
			value: "",
		});
		expect(parseTarget("example:board/office: Vice Chair: 2 ")).toEqual({
			kind: "type",
			key: "example:board/office",
			value: "Vice Chair: 2",
		});
		expect(parseTarget("example/office")).toBeUndefined();
		expect(targetOfType("example:board/office", "")).toBe(
			"example:board/office",
		);
		expect(targetOfType("example:board/office", "Chair")).toBe(
			"example:board/office:Chair",
		);
	});

	it("are people and addresses, each mailed once", async () => {
		const resolve = vi.fn<RecipientType["resolve"]>(async () => [
			{ personId: "P-1" },
			{ address: "Office@Example.org", locale: "fr" },
			{ address: "plain@example.org" },
			{ address: "@ada" },
		]);
		const plan = await planRecipients(
			[{ target: "example:board/office:Chair", access: "internal" }],
			ports(people(), { "example:board/office": resolve }),
		);
		expect(resolve).toHaveBeenCalledExactlyOnceWith({
			protocolId: "p-1",
			typeId: "board",
			value: "Chair",
			access: "internal",
		});
		expect(plan).toEqual({
			recipients: [
				{ address: "office@example.org", locale: "fr", access: "internal" },
				{ address: "plain@example.org", locale: "en", access: "internal" },
				{
					address: "ada@example.org",
					locale: "de",
					access: "internal",
					personId: "P-1",
				},
			],
			omitted: [
				{
					target: "example:board/office:Chair (@ada)",
					reason: "invalid-target",
				},
			],
			failures: [],
		});
	});

	it("are left out while their plugin, or the people plugin for persons, does not run", async () => {
		const plan = await planRecipients(
			[
				{ target: "example:gone/x", access: "public" },
				{ target: "example:board/person", access: "public" },
				{ target: "example:board/none", access: "public" },
			],
			ports(undefined, {
				"example:board/person": async () => [{ personId: "P-1" }],
				"example:board/none": async () => [],
			}),
		);
		expect(plan).toEqual({
			recipients: [],
			omitted: [
				{ target: "example:gone/x", reason: "unknown-type" },
				{ target: "example:board/person", reason: "people-unavailable" },
			],
			failures: [],
		});
	});

	it("that cannot be found do not stop the others, and are reported", async () => {
		const failure = new Error("directory down");
		const plan = await planRecipients(
			[
				{ target: "example:board/office", access: "public" },
				{ target: "x@example.org", access: "public" },
			],
			ports(undefined, {
				"example:board/office": () => Promise.reject(failure),
			}),
		);
		expect(plan.recipients).toHaveLength(1);
		expect(plan.failures).toEqual([failure]);
	});

	it("are warned about in the settings while no plugin has them", async () => {
		const { types } = ports(undefined, {
			"example:board/office": async () => [],
		});
		expect(
			await handleWarnings(
				[
					{ target: "example:board/office", access: "public" },
					{ target: "example:gone/x:1", access: "public" },
				],
				undefined,
				types,
			),
		).toEqual([{ target: "example:gone/x:1", reason: "unknown-type" }]);
	});
});

describe("planRecipients", () => {
	it("sends to an address with the entry's version and the default language", async () => {
		const plan = await planRecipients(
			[{ target: "Board@Example.org", access: "public" }],
			ports(),
		);
		expect(plan).toEqual({
			recipients: [
				{ address: "board@example.org", locale: "en", access: "public" },
			],
			omitted: [],
			failures: [],
		});
	});

	it("expands a person and a group through the people registry", async () => {
		const directory = people();
		const plan = await planRecipients(
			[
				{ target: "@ada", access: "public" },
				{ target: "@board", access: "internal" },
			],
			ports(directory),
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
			ports(),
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
			ports(people()),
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
			ports(),
		);
		expect(withoutRegistry.omitted).toEqual([
			{ target: "@ada", reason: "people-unavailable" },
		]);
	});
});
