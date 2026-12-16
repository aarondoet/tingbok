import { describe, expect, it } from "vitest";
import type { DavConnection } from "./dav.ts";
import {
	applyPull,
	download,
	fetchChanges,
	isStale,
	pullKeyOf,
	rowsOf,
	textOf,
	tokenOf,
	PULL_INTERVAL,
} from "./pull.ts";
import { Temporal } from "@tingbok/plugin-sdk/time";

const NOW = Temporal.Instant.from("2027-01-01T10:00:00Z");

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

describe("rowsOf", () => {
	it("gives no rows for an object that does not parse", () => {
		expect(
			rowsOf(
				"c",
				{
					href: "https://dav.example/x.ics",
					etag: null,
					data: "not calendar text",
				},
				NOW.toString(),
			),
		).toEqual([]);
	});

	it("gives one row per event, with the optional fields as nulls", () => {
		const rows = rowsOf(
			"cal-1",
			{
				href: "https://dav.example/x.ics",
				etag: '"e"',
				data: [
					"BEGIN:VCALENDAR",
					"VERSION:2.0",
					"BEGIN:VEVENT",
					"UID:x",
					"DTSTART:20270101T100000Z",
					"SUMMARY:Plain",
					"END:VEVENT",
					"END:VCALENDAR",
				].join("\r\n"),
			},
			NOW.toString(),
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			calendarId: "cal-1",
			href: "https://dav.example/x.ics",
			recurrenceKey: "",
			uid: "x",
			etag: '"e"',
			summary: "Plain",
			location: null,
			endWall: null,
			tzid: "UTC",
			recurs: false,
			status: "confirmed",
			updatedAt: NOW.toString(),
		});
	});
});

describe("isStale and the slot key", () => {
	it("treats a mirror as stale when it was never pulled or is older than the interval", () => {
		expect(isStale(null, NOW)).toBe(true);
		expect(
			isStale(
				NOW.subtract(PULL_INTERVAL).subtract({ seconds: 1 }).toString(),
				NOW,
			),
		).toBe(true);
		expect(
			isStale(NOW.subtract(PULL_INTERVAL).add({ seconds: 1 }).toString(), NOW),
		).toBe(false);
	});

	it("keys a pull by its slot, so one slot queues one pull", () => {
		const first = pullKeyOf("cal", NOW);
		expect(pullKeyOf("cal", NOW.add({ seconds: 10 }))).toBe(first);
		expect(pullKeyOf("cal", NOW.add(PULL_INTERVAL))).not.toBe(first);
	});
});

describe("applyPull", () => {
	it("applies nothing when the calendar is gone", async () => {
		const db = {
			transaction: async (work: (tx: unknown) => unknown) =>
				work({
					select: () => ({
						from: () => ({
							where: () => ({ for: async () => [] }),
						}),
					}),
				}),
		};
		const outcome = await applyPull(
			db as never,
			{ now: () => NOW },
			"missing",
			null,
			{ changed: [], removed: [] },
		);
		expect(outcome).toBe("gone");
	});
});
