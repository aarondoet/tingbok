import { describe, expect, it } from "vitest";
import { groupsFromClaims, profileFromClaims, readClaim } from "./claims.ts";

describe("readClaim", () => {
	it("reads a top-level claim and a dotted path into nested claims", () => {
		const claims = {
			groups: ["a"],
			realm_access: { roles: ["admin"] },
			resource_access: { tingbok: { roles: ["editor"] } },
		};
		expect(readClaim(claims, "groups")).toEqual(["a"]);
		expect(readClaim(claims, "realm_access.roles")).toEqual(["admin"]);
		expect(readClaim(claims, "resource_access.tingbok.roles")).toEqual([
			"editor",
		]);
	});

	it("prefers a claim whose whole name contains dots", () => {
		const claims = {
			"https://example.org/groups": ["namespaced"],
			"https://example": { "org/groups": ["nested"] },
		};
		expect(readClaim(claims, "https://example.org/groups")).toEqual([
			"namespaced",
		]);
	});

	it("finds nothing through values that are not objects, or in inherited properties", () => {
		const claims = { a: "text", b: ["x"], c: null, d: {} };
		expect(readClaim(claims, "a.length")).toBeUndefined();
		expect(readClaim(claims, "b.0")).toBeUndefined();
		expect(readClaim(claims, "c.x")).toBeUndefined();
		expect(readClaim(claims, "d.toString")).toBeUndefined();
		expect(readClaim(claims, "missing")).toBeUndefined();
	});
});

describe("groupsFromClaims", () => {
	it("takes an array of strings verbatim, without duplicates, in order", () => {
		expect(
			groupsFromClaims(
				{ groups: ["/board/members", "Board", "board", "Board"] },
				"groups",
			),
		).toEqual({
			kind: "groups",
			groups: ["/board/members", "Board", "board"],
		});
		expect(groupsFromClaims({ groups: [] }, "groups")).toEqual({
			kind: "groups",
			groups: [],
		});
	});

	it("counts a single string as one group", () => {
		expect(groupsFromClaims({ groups: "member" }, "groups")).toEqual({
			kind: "groups",
			groups: ["member"],
		});
	});

	it("reads nested claims", () => {
		expect(
			groupsFromClaims(
				{ realm_access: { roles: ["admin"] } },
				"realm_access.roles",
			),
		).toEqual({ kind: "groups", groups: ["admin"] });
	});

	it("treats a missing claim as no groups", () => {
		expect(groupsFromClaims({}, "groups")).toEqual({
			kind: "missing",
			reason: "absent",
		});
		expect(groupsFromClaims({ groups: null }, "groups")).toEqual({
			kind: "missing",
			reason: "absent",
		});
	});

	it("treats a malformed claim as no groups", () => {
		for (const groups of [[1, "a"], { a: 1 }, 42, true, [["a"]]]) {
			expect(groupsFromClaims({ groups }, "groups")).toEqual({
				kind: "missing",
				reason: "malformed",
			});
		}
	});

	it("recognises Entra ID's group overage as a missing claim", () => {
		expect(
			groupsFromClaims(
				{
					_claim_names: { groups: "src1" },
					_claim_sources: { src1: { endpoint: "https://graph" } },
				},
				"groups",
			),
		).toEqual({ kind: "missing", reason: "overage" });
		expect(
			groupsFromClaims({ _claim_names: "groups" }, "groups"),
		).toMatchObject({ reason: "absent" });
	});
});

describe("profileFromClaims", () => {
	it("reads the name, email and preferred username", () => {
		expect(
			profileFromClaims({
				name: "Ida Example",
				email: "ida@example.org",
				preferred_username: "ida",
			}),
		).toEqual({
			name: "Ida Example",
			email: "ida@example.org",
			username: "ida",
		});
	});

	it("ignores claims that are missing, empty or not text", () => {
		expect(
			profileFromClaims({ name: " ", email: 5, preferred_username: null }),
		).toEqual({ name: undefined, email: undefined, username: undefined });
	});
});
