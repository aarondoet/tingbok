import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type FakeBigBlueButton,
	startFakeBigBlueButton,
} from "./fake-bigbluebutton.ts";

const SECRET = "shared-secret";

let server: FakeBigBlueButton;
beforeEach(async () => {
	server = await startFakeBigBlueButton({ secret: SECRET });
});
afterEach(() => server.close());

async function call(
	name: string,
	params: Record<string, string>,
	{ secret = SECRET, algorithm = "sha256" } = {},
): Promise<string> {
	const query = new URLSearchParams(params).toString();
	const checksum = createHash(algorithm)
		.update(name + query + secret)
		.digest("hex");
	const response = await fetch(
		`${server.url}/api/${name}?${query}${query === "" ? "" : "&"}checksum=${checksum}`,
	);
	return response.text();
}

describe("the fake BigBlueButton server", () => {
	it("opens a room once, and lets people join it", async () => {
		const room = { meetingID: "room-1", name: "Board 2026-12-24" };
		await expect(call("join", { meetingID: "room-1" })).resolves.toContain(
			"invalidMeetingIdentifier",
		);
		await expect(call("create", room)).resolves.toContain(
			"<returncode>SUCCESS</returncode>",
		);
		await expect(
			call("create", { ...room, name: "Another name" }),
		).resolves.toContain("duplicateWarning");
		expect([...server.rooms]).toEqual([["room-1", room]]);
		await expect(
			call("join", { meetingID: "room-1", fullName: "Ada & Co" }),
		).resolves.toContain("successfullyJoined");
		expect(server.calls.at(-1)).toEqual({
			call: "join",
			params: { meetingID: "room-1", fullName: "Ada & Co" },
			authentic: true,
		});
	});

	it("accepts the checksums a real server accepts, and refuses every other", async () => {
		const room = { meetingID: "room-1", name: "Board" };
		for (const algorithm of ["sha1", "sha256", "sha384", "sha512"]) {
			await expect(call("create", room, { algorithm })).resolves.toContain(
				"SUCCESS",
			);
		}
		await expect(call("create", room, { secret: "wrong" })).resolves.toContain(
			"checksumError",
		);
		await expect(call("create", room, { algorithm: "md5" })).resolves.toContain(
			"checksumError",
		);
		const unsigned = await fetch(`${server.url}/api/create`);
		await expect(unsigned.text()).resolves.toContain("checksumError");
		expect(server.calls.at(-1)).toEqual({
			call: "create",
			params: {},
			authentic: false,
		});
	});

	it("refuses a room without an ID or a name, and calls it does not know", async () => {
		await expect(call("create", {})).resolves.toContain("validationError");
		await expect(call("create", { meetingID: "room-1" })).resolves.toContain(
			"validationError",
		);
		await expect(call("end", {})).resolves.toContain("unsupportedRequest");
		const elsewhere = await fetch(new URL("/", server.url));
		expect(elsewhere.status).toBe(404);
	});

	it("fails in the ways a test asks for", async () => {
		const room = { meetingID: "room-1", name: "Board" };
		server.mode = "refuse";
		await expect(call("create", room)).resolves.toContain("FAILED");
		server.mode = "garbage";
		await expect(call("create", room)).resolves.toContain("Welcome");
		server.mode = "error";
		await expect(fetch(`${server.url}/api/create`)).resolves.toHaveProperty(
			"status",
			500,
		);
		server.mode = "ok";
		await expect(call("create", room)).resolves.toContain("SUCCESS");
	});
});
