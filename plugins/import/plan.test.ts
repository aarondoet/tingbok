import { expect, it } from "vitest";
import { isFromHere, peopleIn, typeGroups } from "./plan.ts";
import type { SourceProtocol } from "./source.ts";

const protocol = (over: Partial<SourceProtocol> = {}): SourceProtocol => ({
	key: "k",
	name: "n",
	text: "",
	attachments: [],
	missing: [],
	people: [],
	...over,
});
const type = (id: string, name: string, shortName: string) => ({
	id,
	name,
	shortName,
});
const HERE = [
	type("1", "Staff", "ST"),
	type("2", "Board", "BO"),
	type("3", "Council", "CO"),
];

it("counts the protocols of each type, and finds the type here that looks like it", () => {
	const of = (...args: Parameters<typeof type>) =>
		protocol({ type: type(...args) });
	const protocols = [
		of("a", "Meetings", "bo"),
		of("a", "Meetings", "bo"),
		of("b", "council", "X"),
		of("3", "Renamed", "R"),
		of("c", "Party", "P"),
		protocol(),
	];
	expect(typeGroups(protocols, HERE)).toEqual([
		{ id: "a", name: "Meetings", count: 2, match: "2" },
		{ id: "b", name: "council", count: 1, match: "3" },
		{ id: "3", name: "Renamed", count: 1, match: "3" },
		{ id: "c", name: "Party", count: 1, match: "" },
		{ id: "", count: 1, match: "" },
	]);
	expect(isFromHere(protocols, HERE)).toBe(true);
	expect(isFromHere([protocol(), protocols[0]!], HERE)).toBe(false);
});

it("lists everybody once, with what is known, those in most protocols first", () => {
	expect(
		peopleIn(
			[
				protocol({ people: [{ id: "P-1" }, { id: "P-2" }] }),
				protocol({
					people: [
						{ id: "P-3", name: "Dana" },
						{ id: "P-2", name: "B." },
					],
				}),
				protocol({ people: [{ id: "P-3" }, { id: "P-2" }] }),
			],
			new Map([["P-2", { handle: "ben", name: "Ben" }]]),
		),
	).toEqual([
		{ id: "P-2", handle: "ben", name: "Ben", count: 3 },
		{ id: "P-3", name: "Dana", count: 2 },
		{ id: "P-1", count: 1 },
	]);
});
