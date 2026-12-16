import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { m } from "./i18n.gen.js";
import {
	type FakeCaldav,
	startFakeCaldav,
} from "../../../../tests/helpers/fake-caldav.ts";
import {
	createObject,
	connectionFailure,
	connectionReason,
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
		expect(await currentEtag(connection, `${work}missing.ics`)).toBeNull();

		expect((await deleteObject(connection, created.href, '"old"')).status).toBe(
			412,
		);
		expect((await deleteObject(connection, created.href, current)).status).toBe(
			204,
		);
		expect((await deleteObject(connection, created.href, null)).status).toBe(
			404,
		);
	});

	it("skips calendars that hold no events, and names an unnamed one by its address", async () => {
		const other = await startFakeCaldav({
			username: "ana",
			password: "pw-ana",
			calendars: [
				{ name: "tasks", displayName: "Tasks", components: ["VTODO"] },
				{ name: "plain", displayName: "" },
			],
		});
		try {
			const found = await discoverCalendars({
				...connection,
				serverUrl: other.url,
			});
			expect(found).toEqual([
				{
					href: other.calendarUrl("plain"),
					displayName: other.calendarUrl("plain"),
					ctag: "ctag-plain",
				},
			]);
		} finally {
			await other.close();
		}
	});

	it("reads the ETag of a write the server answers without one", async () => {
		const bare: DavConnection = {
			...connection,
			fetch: async (url, init) => {
				const response = await fetch(url, init);
				if (init?.method !== "PUT") return response;
				return new Response(null, { status: response.status });
			},
		};
		const work = server.calendarUrl("work");
		const created = await createObject(bare, work, "bare.ics", ICS);
		expect(created.status).toBe(201);
		expect(created.etag).toMatch(/"etag-/);
		const updated = await updateObject(
			bare,
			created.href,
			created.etag!,
			ICS + "Y",
		);
		expect(updated.etag).toMatch(/"etag-/);
		expect(updated.etag).not.toBe(created.etag);
		await deleteObject(connection, created.href, null);
	});

	it("passes on a failure other than a missing object", async () => {
		const broken: DavConnection = {
			...connection,
			fetch: async () => {
				throw new Error("offline");
			},
		};
		await expect(
			currentEtag(broken, server.calendarUrl("work")),
		).rejects.toThrow("offline");
	});

	it("names a refused address, also when a library wrapped the error, and any other failure as unreachable", () => {
		const refused = Object.assign(new Error("refused"), {
			problem: "not-https",
		});
		expect(connectionFailure(refused)).toBe("account-address-refused");
		expect(connectionFailure(new Error("outer", { cause: refused }))).toBe(
			"account-address-refused",
		);
		expect(
			connectionFailure(new Error("outer", { cause: new Error("inner") })),
		).toBe("account-unreachable");
		expect(connectionFailure(null)).toBe("account-unreachable");
		expect(connectionFailure("text")).toBe("account-unreachable");
	});

	it("gives a refused address its own reason and any other failure the unreachable one", () => {
		const refused = Object.assign(new Error("refused"), {
			problem: "not-https",
		});
		expect(connectionReason(refused)).toBe(m.error_account_address_refused);
		expect(connectionReason(new Error("down"))).toBe(
			m.error_account_unreachable,
		);
	});

	it("discovers a calendar whose server reports no change tag, without one", async () => {
		const plain = await startFakeCaldav({
			username: "ana",
			password: "pw-ana",
			calendars: [{ name: "old", displayName: "Old", ctag: false }],
		});
		try {
			const [found] = await discoverCalendars({
				...connection,
				serverUrl: plain.url,
			});
			expect(found).toEqual({
				href: plain.calendarUrl("old"),
				displayName: "Old",
			});
		} finally {
			await plain.close();
		}
	});
});
