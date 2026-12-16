import { describe, expect, it, vi } from "vitest";
import { registrationsOf } from "./registrations.ts";

const entries = [
	{
		id: "example:notes",
		manifest: {
			syntax: {
				identity: { namespace: "N", assign: vi.fn(async () => "manifest") },
			},
		},
	},
	{
		id: "example:two",
		manifest: {
			syntax: [
				{ lang: "one" },
				{
					lang: "two",
					identity: { namespace: "W", assign: vi.fn(async () => "w") },
				},
			],
		},
	},
	{ id: "example:none", manifest: {} },
] as never;

describe("the registrations of the running plugins", () => {
	it("answers the ID pass with the manifest's assign when no server handler is given", async () => {
		const [registration] = registrationsOf(["example:notes"], entries);
		const request = { namespace: "N", kind: "entry" };
		expect(
			await registration?.contribution.identity?.assign(request as never),
		).toBe("manifest");
	});

	it("registers each contribution of a list, and nothing for a plugin without syntax", () => {
		const registrations = registrationsOf(
			["example:two", "example:none", "example:unknown"],
			entries,
		);
		expect(
			registrations.map((entry) => [entry.pluginId, entry.contribution.lang]),
		).toEqual([
			["example:two", "one"],
			["example:two", "two"],
		]);
	});
});
