import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "./fake-caldav.ts";

describe("the fake CalDAV server", () => {
	let caldav: FakeCaldav;

	beforeEach(async () => {
		caldav = await startFakeCaldav({ username: "pia", password: "secret" });
	});

	afterEach(async () => {
		await caldav.close();
	});

	it("refuses a method it does not implement, from an authorised client", async () => {
		const response = await fetch(`${caldav.url}/dav/calendars/pia/home/`, {
			method: "POST",
			headers: {
				authorization: `Basic ${Buffer.from("pia:secret").toString("base64")}`,
			},
		});
		expect(response.status).toBe(405);
		expect(caldav.requests.at(-1)?.method).toBe("POST");
	});
});
