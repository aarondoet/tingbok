import { describe, expect, it, vi } from "vitest";
import { discoverCalendars } from "./dav.ts";

// A server that answers discovery without any calendar list: the library returns no calendars at all.
vi.mock("tsdav", async (importOriginal) => ({
	...(await importOriginal<typeof import("tsdav")>()),
	createAccount: vi.fn(async () => ({})),
}));

describe("discovery", () => {
	it("reports no calendars when the server lists none", async () => {
		await expect(
			discoverCalendars({
				serverUrl: "https://dav.example.org/",
				username: "ana",
				password: "pw",
				fetch: async () => new Response(null, { status: 404 }),
			}),
		).resolves.toEqual([]);
	});
});
