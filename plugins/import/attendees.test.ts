import { describe, expect, it } from "vitest";
import { numberedPeople, withPeople } from "./attendees.ts";

const LIST = [
	"anna",
	"P-1",
	{ person: "P-2", proxyFor: ["P-3", "ben"] },
	{ person: "cleo", status: "excused" },
	{ guest: "Dana Diaz", id: "P-4" },
	{ guest: "Eli Ek" },
	null,
	7,
];

describe("numberedPeople", () => {
	it("finds everybody named by number, with the name of a guest", () => {
		expect(numberedPeople(LIST)).toEqual([
			{ id: "P-1" },
			{ id: "P-2" },
			{ id: "P-3" },
			{ id: "P-4", name: "Dana Diaz" },
		]);
	});

	it("takes the name from wherever it stands, and the first one of several", () => {
		expect(
			numberedPeople([
				"P-4",
				{ guest: "Dana Diaz", id: "P-4" },
				{ guest: "D. Diaz", id: "P-4" },
			]),
		).toEqual([{ id: "P-4", name: "Dana Diaz" }]);
	});

	it("finds nobody in anything that is no list", () => {
		expect(numberedPeople(undefined)).toEqual([]);
		expect(numberedPeople("P-1")).toEqual([]);
	});
});

describe("withPeople", () => {
	it("gives everybody their number here, and leaves out who has none", () => {
		const numbers = new Map([
			["P-1", "P-101"],
			["P-2", "P-102"],
			["P-4", "P-104"],
		]);
		expect(withPeople(LIST, numbers)).toEqual({
			attendees: [
				"anna",
				"P-101",
				{ person: "P-102", proxyFor: ["ben"] },
				{ person: "cleo", status: "excused" },
				{ guest: "Dana Diaz", id: "P-104" },
				{ guest: "Eli Ek" },
				null,
				7,
			],
			leftOut: ["P-3"],
		});
	});

	it("keeps a guest without a number by name, and names each missing person once", () => {
		expect(
			withPeople(
				["P-1", { person: "P-1" }, { guest: "Dana Diaz", id: "P-4" }],
				new Map(),
			),
		).toEqual({ attendees: [{ guest: "Dana Diaz" }], leftOut: ["P-1"] });
	});

	it("leaves anything that is no list as it is", () => {
		expect(withPeople("all", new Map())).toEqual({
			attendees: "all",
			leftOut: [],
		});
	});
});
