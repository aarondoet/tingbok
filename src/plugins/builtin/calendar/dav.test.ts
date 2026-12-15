import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	type FakeCaldav,
	startFakeCaldav,
} from "../../../../tests/helpers/fake-caldav.ts";
import {
	createObject,
	currentEtag,
	deleteObject,
	discoverCalendars,
	type DavConnection,
	updateObject,
} from "./dav.ts";

let server: FakeCaldav;
let connection: DavConnection;

beforeAll(async () => {
	server = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [
			{ name: "work", displayName: "Work" },
			{ name: "family", displayName: "Family" },
		],
	});
	connection = {
		serverUrl: server.url,
		username: "ana",
		password: "pw-ana",
		fetch: (url, init) => fetch(url, init),
	};
});

afterAll(() => server.close());

const ICS = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";

describe("the CalDAV client", () => {
	it("discovers the calendars of an account", async () => {
		const found = await discoverCalendars(connection);
		expect(found.map((calendar) => calendar.displayName).sort()).toEqual([
			"Family",
			"Work",
		]);
		expect(
			found.find((calendar) => calendar.displayName === "Work")?.href,
		).toBe(server.calendarUrl("work"));
	});

	it("creates, updates and deletes an object with its ETag preconditions", async () => {
		const work = server.calendarUrl("work");
		const created = await createObject(connection, work, "e1.ics", ICS);
		expect(created.status).toBe(201);
		expect(created.etag).toMatch(/"etag-/);
		expect(created.href).toBe(`${work}e1.ics`);

		const again = await createObject(connection, work, "e1.ics", ICS);
		expect(again.status).toBe(412);

		const updated = await updateObject(
			connection,
			created.href,
			created.etag!,
			ICS + "X",
		);
		expect(updated.status).toBeGreaterThanOrEqual(200);
		expect(updated.status).toBeLessThan(300);
		const stale = await updateObject(
			connection,
			created.href,
			created.etag!,
			ICS,
		);
		expect(stale.status).toBe(412);

		const current = await currentEtag(connection, created.href);
		expect(current).toBe(updated.etag);
		expect(await currentEtag(connection, `${work}missing.ics`)).toBeUndefined();

		expect((await deleteObject(connection, created.href, '"old"')).status).toBe(
			412,
		);
		expect((await deleteObject(connection, created.href, current)).status).toBe(
			204,
		);
		expect(
			(await deleteObject(connection, created.href, undefined)).status,
		).toBe(404);
	});
});
