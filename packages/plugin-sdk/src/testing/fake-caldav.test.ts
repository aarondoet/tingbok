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

	it("refuses a request without credentials, or with the wrong password", async () => {
		const none = await fetch(`${caldav.url}/dav/calendars/pia/home/`);
		expect(none.status).toBe(401);
		expect(none.headers.get("www-authenticate")).toBe('Basic realm="fake"');
		const wrong = await fetch(`${caldav.url}/dav/calendars/pia/home/`, {
			headers: {
				authorization: `Basic ${Buffer.from("pia:guess").toString("base64")}`,
			},
		});
		expect(wrong.status).toBe(401);
	});

	it("answers a first sync with the objects of the calendar it names only", async () => {
		const two = await startFakeCaldav({
			username: "pia",
			password: "secret",
			calendars: [
				{ name: "home", displayName: "Home" },
				{ name: "work", displayName: "Work" },
			],
		});
		try {
			two.externalWrite("/dav/calendars/pia/work/a.ics", "BEGIN:VCALENDAR");
			two.externalWrite("/dav/calendars/pia/home/b.ics", "BEGIN:VCALENDAR");
			const response = await fetch(`${two.url}/dav/calendars/pia/home/`, {
				method: "REPORT",
				headers: {
					authorization: `Basic ${Buffer.from("pia:secret").toString("base64")}`,
					"content-type": "application/xml",
				},
				body: '<?xml version="1.0"?><d:sync-collection xmlns:d="DAV:"><d:sync-token></d:sync-token></d:sync-collection>',
			});
			const text = await response.text();
			expect(response.status).toBe(207);
			expect(text).toContain("/dav/calendars/pia/home/b.ics");
			expect(text).not.toContain("/work/a.ics");
		} finally {
			await two.close();
		}
	});

	it("refuses to close a server twice", async () => {
		await caldav.close();
		await expect(caldav.close()).rejects.toThrow();
		caldav = await startFakeCaldav({ username: "pia", password: "secret" });
	});
});
