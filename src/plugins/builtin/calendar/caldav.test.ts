import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { DavConnection } from "./dav.ts";
import { createObject, updateObject } from "./dav.ts";
import {
	caldavProvider,
	download,
	fetchChanges,
	filenameFor,
	PushError,
	putEvent,
	removeObject,
	textOf,
	tokenOf,
} from "./caldav.ts";

let server: FakeCaldav;
const ICS = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
const ICS2 = "BEGIN:VCALENDAR\r\nX-NOTE:second\r\nEND:VCALENDAR\r\n";

beforeAll(async () => {
	server = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "work", displayName: "Work" }],
	});
});

afterAll(() => server.close());

/**
 * A connection to the fake server. `override` may answer a request itself (returning a response) to simulate a
 * refusal; otherwise the request goes to the fake server.
 */
function connectionFor(
	override?: (
		init: RequestInit | undefined,
		url: string,
	) => Response | undefined,
): DavConnection {
	return {
		serverUrl: server.url,
		username: "ana",
		password: "pw-ana",
		fetch: async (url, init) => {
			const answer = override?.(init, url);
			return answer ?? fetch(url, init);
		},
	};
}

/** Answers every write with the given status, and passes other requests through. */
function refuseWrites(status: number, method = "PUT") {
	return (init: RequestInit | undefined) =>
		init?.method === method ? new Response(null, { status }) : undefined;
}

describe("the file name of an object", () => {
	it("is the hash of its UID, so a UID with a slash or colon is a plain file name", () => {
		const name = filenameFor("example:meetings/meeting:1@example.org");
		expect(name).toMatch(/^[0-9a-f]{64}\.ics$/);
		expect(filenameFor("example:meetings/meeting:1@example.org")).toBe(name);
		expect(filenameFor("another")).not.toBe(name);
	});
});

describe("writing an event", () => {
	it("updates a known object when its ETag is stale, after reading the current ETag", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "stale.ics", ICS);
		const written = await putEvent(
			connectionFor(),
			{
				calendarHref: work,
				filename: "stale.ics",
				href: created.href,
				etag: '"stale"',
			},
			ICS2,
		);
		expect(written.href).toBe(created.href);
		expect(written.etag).toBeDefined();
		// The server's copy had changed under the stale ETag, so it was overwritten.
		expect(written.overwritten).toBe(true);
		expect(server.objects.get(new URL(created.href).pathname)?.data).toContain(
			"X-NOTE:second",
		);
	});

	it("does not flag a conflict that an earlier attempt of the same push caused", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "retry.ics", ICS);
		// The earlier attempt wrote ICS2 and stopped before it stored the new ETag: the link still has the old one.
		await updateObject(connectionFor(), created.href, created.etag!, ICS2);
		const written = await putEvent(
			connectionFor(),
			{
				calendarHref: work,
				filename: "retry.ics",
				href: created.href,
				etag: created.etag,
			},
			ICS2,
		);
		expect(written.overwritten).toBe(false);
		expect(server.objects.get(new URL(created.href).pathname)?.data).toContain(
			"X-NOTE:second",
		);
	});

	it("updates a known object without an ETag by reading its current one", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(
			connectionFor(),
			work,
			"noetag.ics",
			ICS,
		);
		const written = await putEvent(
			connectionFor(),
			{
				calendarHref: work,
				filename: "noetag.ics",
				href: created.href,
				etag: null,
			},
			ICS2,
		);
		expect(written.href).toBe(created.href);
	});

	it("creates the object again when the known one is gone", async () => {
		const work = server.calendarUrl("work");
		const written = await putEvent(
			connectionFor(),
			{
				calendarHref: work,
				filename: "gone.ics",
				href: `${work}gone.ics`,
				etag: '"old"',
			},
			ICS,
		);
		expect(written.href).toBe(`${work}gone.ics`);
		expect(written.overwritten).toBe(false);
		expect(server.objects.has(new URL(`${work}gone.ics`).pathname)).toBe(true);
	});

	it("refuses an update that fails for another reason, and says which status", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(
			connectionFor(),
			work,
			"broken.ics",
			ICS,
		);
		const failing = putEvent(
			connectionFor(refuseWrites(500)),
			{
				calendarHref: work,
				filename: "broken.ics",
				href: created.href,
				etag: created.etag ?? null,
			},
			ICS2,
		);
		await expect(failing).rejects.toBeInstanceOf(PushError);
		await expect(failing).rejects.toMatchObject({
			status: 500,
			name: "PushError",
		});
	});

	it("updates an object another writer created under the same name", async () => {
		const work = server.calendarUrl("work");
		await createObject(connectionFor(), work, "race.ics", ICS);
		const written = await putEvent(
			connectionFor(),
			{ calendarHref: work, filename: "race.ics", href: null, etag: null },
			ICS2,
		);
		expect(written.href).toBe(`${work}race.ics`);
		expect(written.etag).toBeDefined();
	});

	it("fails when the object exists and the update of it is refused", async () => {
		const work = server.calendarUrl("work");
		await createObject(connectionFor(), work, "refused.ics", ICS);
		let writes = 0;
		// The create reaches the server (and conflicts); the update that follows is refused.
		await expect(
			putEvent(
				connectionFor((init) => {
					if (init?.method !== "PUT") return undefined;
					writes += 1;
					return writes === 1 ? undefined : new Response(null, { status: 500 });
				}),
				{ calendarHref: work, filename: "refused.ics", href: null, etag: null },
				ICS2,
			),
		).rejects.toMatchObject({ status: 412, name: "PushError" });
	});

	it("fails when the server refuses the create", async () => {
		const work = server.calendarUrl("work");
		await expect(
			putEvent(
				connectionFor(refuseWrites(500)),
				{ calendarHref: work, filename: "nope.ics", href: null, etag: null },
				ICS,
			),
		).rejects.toMatchObject({ status: 500, name: "PushError" });
	});

	it("keeps going when the update after a conflict is refused, and creates over it", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "again.ics", ICS);
		let writes = 0;
		const written = await putEvent(
			connectionFor((init) => {
				if (init?.method !== "PUT") return undefined;
				writes += 1;
				// The first write is the stale update, the second its retry: refuse the retry only.
				return writes === 2 ? new Response(null, { status: 500 }) : undefined;
			}),
			{
				calendarHref: work,
				filename: "again.ics",
				href: created.href,
				etag: '"stale"',
			},
			ICS2,
		);
		expect(written.href).toBe(created.href);
	});
});

it("fails a create the server refuses as taken when no object is there to update", async () => {
	const work = server.calendarUrl("work");
	await expect(
		putEvent(
			connectionFor(refuseWrites(412)),
			{ calendarHref: work, filename: "phantom.ics", href: null, etag: null },
			ICS,
		),
	).rejects.toMatchObject({ status: 412, name: "PushError" });
});

describe("removing an object", () => {
	it("removes an object with its ETag", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "rm.ics", ICS);
		await expect(
			removeObject(connectionFor(), created.href, created.etag ?? null),
		).resolves.toBeUndefined();
		expect(server.objects.has(new URL(created.href).pathname)).toBe(false);
	});

	it("removes an object whose ETag has moved on, with its current ETag", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "moved.ics", ICS);
		await expect(
			removeObject(connectionFor(), created.href, '"not-the-etag"'),
		).resolves.toBeUndefined();
		expect(server.objects.has(new URL(created.href).pathname)).toBe(false);
	});

	it("accepts an object that is already gone", async () => {
		const work = server.calendarUrl("work");
		await expect(
			removeObject(connectionFor(), `${work}already-gone.ics`, null),
		).resolves.toBeUndefined();
	});

	it("stops when the object is gone after a conflict", async () => {
		const work = server.calendarUrl("work");
		await expect(
			removeObject(
				connectionFor(refuseWrites(412, "DELETE")),
				`${work}vanished.ics`,
				'"x"',
			),
		).resolves.toBeUndefined();
	});

	it("fails when the server refuses the removal, and says which status", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "deny.ics", ICS);
		await expect(
			removeObject(
				connectionFor(refuseWrites(500, "DELETE")),
				created.href,
				created.etag ?? null,
			),
		).rejects.toMatchObject({ status: 500, name: "PushError" });
	});

	it("fails when the removal is refused again after a conflict", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connectionFor(), work, "twice.ics", ICS);
		let deletes = 0;
		await expect(
			removeObject(
				connectionFor((init) => {
					if (init?.method !== "DELETE") return undefined;
					deletes += 1;
					return new Response(null, { status: deletes === 1 ? 412 : 500 });
				}),
				created.href,
				'"stale"',
			),
		).rejects.toMatchObject({ status: 500 });
	});
});

describe("textOf and tokenOf", () => {
	it("reads a property's text and ignores anything else", () => {
		expect(textOf('"etag-1"')).toBe('"etag-1"');
		expect(textOf({ value: "x" })).toBeUndefined();
		expect(textOf(undefined)).toBeUndefined();
	});

	it("takes the sync token of the first answer that carries one", () => {
		expect(tokenOf([])).toBeUndefined();
		expect(tokenOf([{ raw: undefined }])).toBeUndefined();
		expect(tokenOf([{ raw: { multistatus: {} } }])).toBeUndefined();
		expect(
			tokenOf([{ raw: { multistatus: { syncToken: "" } } }]),
		).toBeUndefined();
		expect(
			tokenOf([{}, { raw: { multistatus: { syncToken: "sync-4" } } }]),
		).toBe("sync-4");
	});
});

describe("download", () => {
	const connection = (answer: (url: string) => Response): DavConnection => ({
		serverUrl: "https://dav.example",
		username: "ana",
		password: "pw",
		fetch: async (url) => answer(url),
	});

	it("keeps the objects that still exist and leaves out one that vanished", async () => {
		const found = await download(
			connection((url) =>
				url.endsWith("gone.ics")
					? new Response(null, { status: 404 })
					: new Response("BEGIN:VCALENDAR", { status: 200 }),
			),
			["https://dav.example/a/here.ics", "https://dav.example/a/gone.ics"],
			new Map([["https://dav.example/a/here.ics", '"e1"']]),
		);
		expect(found).toEqual([
			{
				href: "https://dav.example/a/here.ics",
				etag: '"e1"',
				data: "BEGIN:VCALENDAR",
			},
		]);
	});
});

describe("fetchChanges", () => {
	const xml = (body: string) =>
		new Response(
			`<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${body}</d:multistatus>`,
			{ status: 207, headers: { "content-type": "application/xml" } },
		);
	const member = (href: string, etag: string) =>
		`<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${etag}</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
	const bare = (href: string, status: string) =>
		`<d:response><d:href>${href}</d:href><d:status>HTTP/1.1 ${status}</d:status></d:response>`;
	const CALENDAR = "https://dav.example/dav/calendars/ana/work/";
	const connectionWith = (
		answer: (method: string, body: string) => Response,
	): DavConnection => ({
		serverUrl: "https://dav.example",
		username: "ana",
		password: "pw",
		fetch: async (_url, init) =>
			answer(String(init?.method ?? "GET"), String(init?.body ?? "")),
	});

	it("reads a full answer: the changed members with their ETags, the removed ones, and no token", async () => {
		const answer = await fetchChanges(
			connectionWith((method) =>
				method === "GET"
					? new Response("BEGIN:VCALENDAR", { status: 200 })
					: xml(
							[
								bare("/dav/calendars/ana/work/", "200 OK"),
								member("/dav/calendars/ana/work/b.ics", '"e-b"'),
								bare("/dav/calendars/ana/work/c.ics", "404 Not Found"),
								bare("/dav/calendars/ana/work/d.ics", "200 OK"),
							].join(""),
						),
			),
			CALENDAR,
			null,
			new Map(),
		);
		expect(answer.removed).toEqual([
			"https://dav.example/dav/calendars/ana/work/c.ics",
		]);
		expect(answer.listed).toEqual([
			"https://dav.example/dav/calendars/ana/work/b.ics",
			"https://dav.example/dav/calendars/ana/work/d.ics",
		]);
		expect(answer.changed.map((item) => [item.href, item.etag])).toEqual([
			["https://dav.example/dav/calendars/ana/work/b.ics", '"e-b"'],
			["https://dav.example/dav/calendars/ana/work/d.ics", null],
		]);
		expect(answer.syncToken).toBeUndefined();
	});

	it("tries again without the stored token when the server fails the report", async () => {
		const bodies: string[] = [];
		const answer = await fetchChanges(
			connectionWith((_method, body) => {
				bodies.push(body);
				return body.includes("t1")
					? new Response("", { status: 500 })
					: xml("<d:sync-token>t3</d:sync-token>");
			}),
			CALENDAR,
			"t1",
			new Map(),
		);
		expect(bodies).toHaveLength(2);
		expect(bodies[0]).toContain("t1");
		expect(answer.syncToken).toBe("t3");
	});

	it("falls back to listing the ETags when the report cannot reach the server", async () => {
		const answer = await fetchChanges(
			connectionWith((method) => {
				if (method === "REPORT") throw new TypeError("fetch failed");
				return xml(
					bare("/dav/calendars/ana/work/only.ics", "200 OK")
						.replace(
							"<d:status>",
							'<d:propstat><d:prop><d:getetag>"e-only"</d:getetag></d:prop><d:status>',
						)
						.replace(
							"</d:status></d:response>",
							"</d:status></d:propstat></d:response>",
						),
				);
			}),
			CALENDAR,
			"t1",
			new Map(),
		);
		expect(answer.listed).toEqual([
			"https://dav.example/dav/calendars/ana/work/only.ics",
		]);
	});

	it("falls back to listing the ETags when the server refuses sync-collection", async () => {
		const known = new Map<string, string | null>([
			["https://dav.example/dav/calendars/ana/work/f.ics", '"e-old"'],
			["https://dav.example/dav/calendars/ana/work/h.ics", '"e-h"'],
			["https://dav.example/dav/calendars/ana/work/gone.ics", '"e-g"'],
		]);
		const answer = await fetchChanges(
			connectionWith((method) => {
				if (method === "GET")
					return new Response("BEGIN:VCALENDAR", { status: 200 });
				if (method === "PROPFIND")
					return xml(
						[
							bare("/dav/calendars/ana/work/", "200 OK"),
							member("/dav/calendars/ana/work/f.ics", '"e-new"'),
							member("/dav/calendars/ana/work/n.ics", '"e-n"'),
							member("/dav/calendars/ana/work/h.ics", '"e-h"'),
							bare("/dav/calendars/ana/work/m.ics", "200 OK"),
							"<d:response><d:status>HTTP/1.1 200 OK</d:status></d:response>",
						].join(""),
					);
				return new Response("", { status: 501 });
			}),
			CALENDAR,
			"t1",
			known,
		);
		expect(answer.removed).toEqual([
			"https://dav.example/dav/calendars/ana/work/gone.ics",
		]);
		expect(answer.changed.map((item) => item.href)).toEqual([
			"https://dav.example/dav/calendars/ana/work/f.ics",
			"https://dav.example/dav/calendars/ana/work/n.ics",
			"https://dav.example/dav/calendars/ana/work/m.ics",
		]);
		expect(answer.listed).toHaveLength(4);
	});
});

describe("the CalDAV service on a server that gives no versions", () => {
	it("writes, reads and removes events without them", async () => {
		const requests: [string, string | null][] = [];
		const provider = caldavProvider(async (url, init) => {
			const method = String(init?.method ?? "GET");
			const headers = new Headers(init?.headers);
			requests.push([method, headers.get("if-match")]);
			if (method === "REPORT") return new Response("", { status: 501 });
			if (method === "PROPFIND") {
				return new Response(
					`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/work/a.ics</d:href><d:status>HTTP/1.1 200 OK</d:status></d:response></d:multistatus>`,
					{ status: 207, headers: { "content-type": "application/xml" } },
				);
			}
			return new Response(method === "GET" ? ICS : null, {
				status: method === "GET" ? 200 : 204,
			});
		});
		const account = {
			values: { serverUrl: "https://dav.example/", username: "ana" },
			secrets: { password: "pw" },
			renew: async () => ({}),
		};
		const calendarId = "https://dav.example/work/";
		const changes = await provider.changes(account, {
			calendarId,
			known: new Map([["https://dav.example/work/b.ics", undefined]]),
		});
		expect(changes).toEqual({
			changed: [{ id: "https://dav.example/work/a.ics", ics: ICS }],
			removed: ["https://dav.example/work/b.ics"],
			all: ["https://dav.example/work/a.ics"],
		});
		const written = await provider.write(account, {
			calendarId,
			uid: "u-1",
			event: { title: "One", start: Temporal.PlainDate.from("2027-01-01") },
			timeZone: "UTC",
			ics: ICS,
		});
		expect(written).toEqual({
			id: calendarId + filenameFor("u-1"),
			overwritten: false,
		});
		await provider.remove(account, { calendarId, id: written.id });
		expect(requests.at(-1)).toEqual(["DELETE", null]);
	});
});
