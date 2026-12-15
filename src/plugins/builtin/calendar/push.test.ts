import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	type FakeCaldav,
	startFakeCaldav,
} from "../../../../tests/helpers/fake-caldav.ts";
import type { DavConnection } from "./dav.ts";
import { createObject, updateObject } from "./dav.ts";
import { filenameFor, PushError, putEvent, removeObject } from "./push.ts";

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
