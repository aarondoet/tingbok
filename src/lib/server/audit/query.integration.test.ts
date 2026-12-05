import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { auditCsvStream, CSV_BATCH, CSV_HEADER } from "./csv.ts";
import { appendAudit } from "./log.ts";
import { auditPage, PAGE_SIZE, parseAuditQuery } from "./query.ts";

useLocale("en");

const database = await useTestDatabase();
await startDatabase(configFor(database), {
	log: { info: () => {}, fatal: () => {} },
});
afterAll(async () => {
	await stopDatabase();
});

const at = (text: string) => () => Temporal.Instant.from(text);

// Bulk entries first (62 in all), then three that the filters find.
for (let index = 0; index < 60; index++) {
	await appendAudit(
		db(),
		{ action: "core:bulk.event", actor: { kind: "system" } },
		at("2026-12-01T12:00:00Z"),
	);
}
const login = await appendAudit(
	db(),
	{
		action: "core:auth.login",
		actor: { kind: "token", id: "tok-1" },
		target: { kind: "session", id: "sess-1" },
		metadata: { note: "=HYPERLINK(1)" },
		request: { ip: "192.0.2.7", userAgent: "Firefox", requestId: "r-1" },
	},
	at("2026-12-03T12:00:00Z"),
);
const change = await appendAudit(
	db(),
	{
		action: "core:meeting-type.access-changed",
		actor: { kind: "user", id: "=cmd" },
		target: { kind: "meeting-type", id: "type-1" },
		metadata: { before: {}, after: {} },
	},
	at("2026-12-05T10:00:00Z"),
);

const query = (text: string) => parseAuditQuery(new URLSearchParams(text));

describe("the audit page", () => {
	it("shows the newest page and points to the older entries", async () => {
		const first = await auditPage(db(), query(""), "UTC");
		expect(first.entries).toHaveLength(PAGE_SIZE);
		expect(first.entries[0]!.seq).toBe(change.seq);
		expect(first.older).toBe(first.entries.at(-1)!.seq);
		expect(first.selected).toBeUndefined();
	});

	it("continues below the chain position it is given, with the rest of the entries", async () => {
		const first = await auditPage(db(), query(""), "UTC");
		const second = await auditPage(db(), query(`before=${first.older}`), "UTC");
		expect(second.entries).toHaveLength(62 - PAGE_SIZE);
		expect(second.entries.every((e) => e.seq < first.older!)).toBe(true);
		expect(second.older).toBeUndefined();
	});

	it("filters by actor, action and target", async () => {
		const token = await auditPage(db(), query("actor=token"), "UTC");
		expect(token.entries.map((e) => e.action)).toEqual(["core:auth.login"]);
		const action = await auditPage(
			db(),
			query("action=core:meeting-type.access-changed"),
			"UTC",
		);
		expect(action.entries.map((e) => e.seq)).toEqual([change.seq]);
		const target = await auditPage(db(), query("target=sess-1"), "UTC");
		expect(target.entries.map((e) => e.seq)).toEqual([login.seq]);
	});

	it("filters by calendar days in the instance zone", async () => {
		// 10:00 UTC on the 5th is 11:00 in Berlin, so it is on the 5th there too.
		const day = await auditPage(
			db(),
			query("from=2026-12-05&to=2026-12-05"),
			"Europe/Berlin",
		);
		expect(day.entries.map((e) => e.seq)).toEqual([change.seq]);
		// In Auckland it is 23:00 on the 5th, and the 6th starts after it.
		const none = await auditPage(
			db(),
			query("from=2026-12-06&to=2026-12-06"),
			"Pacific/Auckland",
		);
		expect(none.entries).toEqual([]);
	});

	it("loads the entry of the drawer even when it lies on another page", async () => {
		const page = await auditPage(db(), query(`entry=${login.id}`), "UTC");
		expect(page.selected?.seq).toBe(login.seq);
		expect(page.selected?.metadata).toEqual({ note: "=HYPERLINK(1)" });
	});
});

describe("the CSV export", () => {
	/** The export's text, after checking its byte-order mark (which `Response.text()` would drop). */
	async function bodyOf(stream: ReadableStream<Uint8Array>): Promise<string> {
		const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
		expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		return new TextDecoder().decode(bytes.slice(3));
	}
	const linesOf = (body: string) => body.split("\r\n").filter(Boolean);

	it("starts with a byte-order mark and the header, then every entry newest first", async () => {
		const body = await bodyOf(auditCsvStream(db(), {}, "UTC"));
		expect(body.startsWith(`${CSV_HEADER}\r\n`)).toBe(true);
		const lines = linesOf(body);
		expect(lines).toHaveLength(1 + 62);
		expect(lines[1]!.startsWith(`${change.seq},`)).toBe(true);
	});

	it("neutralises a formula in an actor id", async () => {
		const body = await bodyOf(auditCsvStream(db(), {}, "UTC"));
		expect(body).toContain(",user,'=cmd,");
	});

	it("exports only the entries of the filter", async () => {
		const body = await bodyOf(auditCsvStream(db(), { actor: "token" }, "UTC"));
		const lines = linesOf(body);
		expect(lines).toHaveLength(2);
		expect(lines[1]).toContain("core:auth.login");
		expect(lines[1]).toContain('"{""note"":""=HYPERLINK(1)""}"');
	});

	it("reads more than one batch and keeps every entry once", async () => {
		for (let index = 0; index < CSV_BATCH; index++) {
			await appendAudit(
				db(),
				{ action: "core:batch.event", actor: { kind: "system" } },
				at("2026-12-02T12:00:00Z"),
			);
		}
		const body = await bodyOf(
			auditCsvStream(db(), { action: "core:batch.event" }, "UTC"),
		);
		const lines = linesOf(body);
		expect(lines).toHaveLength(1 + CSV_BATCH);
		const seqs = lines.slice(1).map((line) => Number(line.split(",")[0]));
		expect(new Set(seqs).size).toBe(CSV_BATCH);
		expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
	}, 120_000);
});
