import { describe, expect, it } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import {
	accessOf,
	accessText,
	endpointLabel,
	groupsOf,
	permissionText,
} from "./api-docs.ts";

useLocale("en");

describe("the access an operation accepts", () => {
	it("is anyone when the requirement list is empty or includes an empty requirement", () => {
		expect(accessOf(undefined)).toBe("anyone");
		expect(accessOf([])).toBe("anyone");
		expect(accessOf([{ bearerAuth: [] }, {}])).toBe("anyone");
	});

	it("names the callers that remain", () => {
		expect(accessOf([{ bearerAuth: [] }, { cookieAuth: [] }])).toBe("both");
		expect(accessOf([{ bearerAuth: [] }])).toBe("key");
		expect(accessOf([{ cookieAuth: [] }])).toBe("session");
	});
});

describe("the endpoints of the document, grouped by tag", () => {
	it("keeps document order and uses an empty tag when none is given", () => {
		const groups = groupsOf({
			paths: {
				"/api/v1/a": {
					get: {
						summary: "A",
						tags: ["one"],
						security: [{ cookieAuth: [] }],
						"x-permission": "p.a",
					},
				},
				"/api/v1/b": {
					post: { tags: ["one"], security: [] },
					get: { summary: "B" },
				},
			},
		});
		expect(groups).toEqual([
			{
				tag: "one",
				endpoints: [
					{
						method: "GET",
						path: "/api/v1/a",
						summary: "A",
						permission: "p.a",
						access: "session",
					},
					{
						method: "POST",
						path: "/api/v1/b",
						summary: "",
						permission: undefined,
						access: "anyone",
					},
				],
			},
			{
				tag: "",
				endpoints: [
					{
						method: "GET",
						path: "/api/v1/b",
						summary: "B",
						permission: undefined,
						access: "anyone",
					},
				],
			},
		]);
	});

	it("is empty for a document without paths", () => {
		expect(groupsOf({})).toEqual([]);
	});
});

describe("the texts of an endpoint", () => {
	it("names the callers an endpoint accepts", () => {
		expect(accessText("key")).toBe("an API key");
		expect(accessText("session")).toBe("a signed-in session");
		expect(accessText("both")).toBe("an API key or a signed-in session");
		expect(accessText("anyone")).toBe("anyone");
	});

	it("names the permission, or none", () => {
		expect(permissionText("core:protocol.read")).toBe("core:protocol.read");
		expect(permissionText(undefined)).toBe("none");
	});
});

describe("the label of an endpoint", () => {
	it("is its method and path", () => {
		expect(endpointLabel({ method: "POST", path: "/api/v1/x" })).toBe(
			"POST /api/v1/x",
		);
	});
});
