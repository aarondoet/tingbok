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
] as never;

describe("the registrations of the running plugins", () => {
	it("answers the ID pass with the manifest's assign when no server handler is given", async () => {
		const [registration] = registrationsOf(["example:notes"], entries);
		const request = { namespace: "N", kind: "entry" };
		expect(
			await registration?.contribution.identity?.assign(request as never),
		).toBe("manifest");
	});
});
