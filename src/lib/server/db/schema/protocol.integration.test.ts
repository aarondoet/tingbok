import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../../config.ts";
import { connect } from "../client.ts";
import { migrateDatabase } from "../migrate.ts";
import { user } from "./auth.ts";
import { meetingType } from "./meeting-types.ts";
import {
	agendaItem,
	protocol,
	protocolAttachment,
	protocolExport,
	protocolTag,
	ruleOccurrence,
	ruleRun,
} from "./protocol.ts";
import { storedFile } from "./stored-file.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

// raw-sql: one meeting type, and two stored files for attachments and exports.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
await database.sql`
	INSERT INTO stored_file (storage_key, mime, kind, delete_after) VALUES
		('files/attachment-a', 'application/pdf', 'attachment', now()),
		('files/export-a', 'application/pdf', 'export', now())`;
const typeId = type!.id as string;

/** Inserts a planned protocol of the board, and returns its id. */
async function newProtocol(slug: string): Promise<string> {
	// raw-sql: a planned protocol with only the required columns.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${slug}, ${typeId}) RETURNING id`;
	return row!.id as string;
}

/** The id of the attachment file, which the attachment tests refer to. */
async function fileId(): Promise<string> {
	// raw-sql: the stored file of the attachment tests.
	const [row] = await database.sql`
		SELECT id FROM stored_file WHERE storage_key = 'files/attachment-a'`;
	return row!.id as string;
}

describe("the protocol table", () => {
	it("fills in the defaults of a planned protocol", async () => {
		// raw-sql: a protocol with only the required columns, to read the defaults back.
		const [row] = await database.sql`
			INSERT INTO protocol (slug, type_id) VALUES ('bm-2026-12-01', ${typeId})
			RETURNING status, version, indexing, has_internal, date_only, starts_at_local, drafted_at, published_markdown`;
		expect(row).toEqual({
			status: "planned",
			version: 1,
			indexing: "inherit",
			has_internal: false,
			date_only: false,
			starts_at_local: null,
			drafted_at: null,
			published_markdown: null,
		});
	});

	it("keeps slugs unique and in the documented form", async () => {
		await database.sql`INSERT INTO protocol (slug, type_id) VALUES ('bm-2026-12-02', ${typeId})`;
		await expect(
			// raw-sql: a duplicate slug, which the unique constraint must reject.
			database.sql`INSERT INTO protocol (slug, type_id) VALUES ('bm-2026-12-02', ${typeId})`,
		).rejects.toThrow(/protocol_slug_key/);
		// raw-sql: the same date with a collision number is a valid slug.
		await database.sql`INSERT INTO protocol (slug, type_id) VALUES ('bm-2026-12-02-2', ${typeId})`;
		await expect(
			// raw-sql: a slug without a date, which the pattern must reject.
			database.sql`INSERT INTO protocol (slug, type_id) VALUES ('bm-minutes', ${typeId})`,
		).rejects.toThrow(/protocol_slug/);
		await expect(
			// raw-sql: a slug in capitals, which the pattern must reject.
			database.sql`INSERT INTO protocol (slug, type_id) VALUES ('BM-2026-12-03', ${typeId})`,
		).rejects.toThrow(/protocol_slug/);
	});

	it("needs an existing meeting type", async () => {
		await expect(
			// raw-sql: a type that does not exist, which the foreign key must reject.
			database.sql`INSERT INTO protocol (slug, type_id) VALUES ('bm-2026-12-04', gen_random_uuid())`,
		).rejects.toThrow(/foreign key/);
	});

	it("does not let a meeting type with protocols be deleted", async () => {
		// raw-sql: a type of its own with one protocol, then an attempt to delete the type.
		const [gone] =
			await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Kept', 'KP') RETURNING id`;
		await database.sql`INSERT INTO protocol (slug, type_id) VALUES ('kp-2026-12-05', ${gone!.id})`;
		await expect(
			database.sql`DELETE FROM meeting_type WHERE id = ${gone!.id}`,
		).rejects.toThrow(/foreign key/);
	});

	it("accepts only the five statuses and the three indexing values", async () => {
		await expect(
			// raw-sql: a status outside the lifecycle, which the check must reject.
			database.sql`INSERT INTO protocol (slug, type_id, status, drafted_at) VALUES ('bm-2026-12-06', ${typeId}, 'archived', now())`,
		).rejects.toThrow(/protocol_status/);
		await expect(
			// raw-sql: an indexing value outside the three, which the check must reject.
			database.sql`INSERT INTO protocol (slug, type_id, indexing) VALUES ('bm-2026-12-07', ${typeId}, 'maybe')`,
		).rejects.toThrow(/protocol_indexing/);
		await expect(
			// raw-sql: a version below one, which the check must reject.
			database.sql`INSERT INTO protocol (slug, type_id, version) VALUES ('bm-2026-12-08', ${typeId}, 0)`,
		).rejects.toThrow(/protocol_version/);
	});

	it("is drafted from the first draft on", async () => {
		await expect(
			// raw-sql: a draft without its first-draft instant, which the check must reject.
			database.sql`INSERT INTO protocol (slug, type_id, status) VALUES ('bm-2026-12-09', ${typeId}, 'draft')`,
		).rejects.toThrow(/protocol_drafted/);
		// raw-sql: a draft with its instant is valid, and so is an in-progress protocol without one.
		await database.sql`INSERT INTO protocol (slug, type_id, status, drafted_at) VALUES ('bm-2026-12-10', ${typeId}, 'draft', now())`;
		await database.sql`INSERT INTO protocol (slug, type_id, status) VALUES ('bm-2026-12-11', ${typeId}, 'in-progress')`;
	});

	it("carries its frozen copies once it is published", async () => {
		await expect(
			// raw-sql: a published protocol without its frozen copies, which the check must reject.
			database.sql`INSERT INTO protocol (slug, type_id, status, drafted_at) VALUES ('bm-2026-12-12', ${typeId}, 'published', now())`,
		).rejects.toThrow(/protocol_published/);
		// raw-sql: a published protocol with its frozen copies and publisher is valid.
		await database.sql`
			INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public)
			VALUES ('bm-2026-12-13', ${typeId}, 'published', now(), now(), '# Full', '# Public')`;
	});

	it("reads the wall-clock start and the first-draft instant as Temporal values", async () => {
		// raw-sql: a wall-clock start, written as the indexer does, on a protocol that was drafted.
		await database.sql`UPDATE protocol SET starts_at_local = '2026-12-07 18:30:00', status = 'draft', drafted_at = '2026-12-07 17:00:00+00' WHERE slug = 'bm-2026-12-10'`;
		const found = await db.query.protocol.findFirst({
			where: { slug: "bm-2026-12-10" },
		});
		expect(found?.startsAtLocal?.toString()).toBe("2026-12-07T18:30:00");
		expect(found?.draftedAt?.toString()).toBe("2026-12-07T17:00:00Z");
	});
});

describe("the agenda", () => {
	it("keeps the items in order, with one anchor each", async () => {
		const agendaProtocol = await newProtocol("bm-2026-12-20");
		await database.sql`
			INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset) VALUES
				(${agendaProtocol}, 0, 'Welcome', 'welcome', 0),
				(${agendaProtocol}, 1, 'Budget', 'budget', 40)`;
		await expect(
			// raw-sql: a second item at an existing position, which the primary key must reject.
			database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset) VALUES (${agendaProtocol}, 1, 'Dup', 'dup', 80)`,
		).rejects.toThrow(/agenda_item_pkey/);
		await expect(
			// raw-sql: a second item with an existing anchor, which the unique index must reject.
			database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset) VALUES (${agendaProtocol}, 2, 'Again', 'budget', 80)`,
		).rejects.toThrow(/agenda_item_anchor/);
	});

	it("keeps the real heading of an internal item apart, with an internal anchor", async () => {
		const agendaProtocol = await newProtocol("bm-2026-12-21");
		// raw-sql: an internal item with its real heading and its anchor.
		await database.sql`
			INSERT INTO agenda_item (protocol_id, position, title, internal, internal_title, anchor, start_offset)
			VALUES (${agendaProtocol}, 0, 'Personnel', true, 'Staff case', 'internal-1', 0)`;
		await expect(
			// raw-sql: a real heading on an item that is not internal, which the check must reject.
			database.sql`INSERT INTO agenda_item (protocol_id, position, title, internal, internal_title, anchor, start_offset) VALUES (${agendaProtocol}, 1, 'Open', false, 'Staff case', 'open', 0)`,
		).rejects.toThrow(/agenda_item_internal_title/);
		await expect(
			// raw-sql: an internal item whose anchor is not internal-<n>, which the check must reject.
			database.sql`INSERT INTO agenda_item (protocol_id, position, title, internal, anchor, start_offset) VALUES (${agendaProtocol}, 2, 'Hidden', true, 'staff', 0)`,
		).rejects.toThrow(/agenda_item_internal_anchor/);
	});

	it("goes with its protocol", async () => {
		const agendaProtocol = await newProtocol("bm-2026-12-22");
		await database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset) VALUES (${agendaProtocol}, 0, 'Gone', 'gone', 0)`;
		await database.sql`DELETE FROM protocol WHERE id = ${agendaProtocol}`;
		// raw-sql: counts the items the cascade left behind.
		const [left] =
			await database.sql`SELECT count(*)::int AS n FROM agenda_item WHERE protocol_id = ${agendaProtocol}`;
		expect(left).toEqual({ n: 0 });
	});
});

describe("attachments, exports and rule runs", () => {
	it("keeps attachment names unique ignoring case, with a known access level", async () => {
		const attached = await newProtocol("bm-2026-12-30");
		await database.sql`INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES (${attached}, 'Plan.pdf', 'internal', ${await fileId()})`;
		await expect(
			// raw-sql: the same name in another case, which the functional unique index must reject.
			database.sql`INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES (${attached}, 'plan.PDF', 'public', ${await fileId()})`,
		).rejects.toThrow(/protocol_attachment_name_lower/);
		await expect(
			// raw-sql: an access level outside the two, which the check must reject.
			database.sql`INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES (${attached}, 'other', 'editorial', ${await fileId()})`,
		).rejects.toThrow(/protocol_attachment_access/);
	});

	it("refers to a stored file that exists, and keeps a referenced file", async () => {
		const attached = await newProtocol("bm-2026-12-31");
		await expect(
			// raw-sql: a file that does not exist, which the foreign key must reject.
			database.sql`INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES (${attached}, 'missing', 'public', gen_random_uuid())`,
		).rejects.toThrow(/foreign key/);
		// raw-sql: a file in use by an attachment cannot be removed by its row alone.
		await expect(
			database.sql`DELETE FROM stored_file WHERE storage_key = 'files/attachment-a'`,
		).rejects.toThrow(/foreign key/);
	});

	it("keeps one export per kind and access level", async () => {
		const exported = await newProtocol("bm-2027-01-02");
		// raw-sql: a plugin's kind, which the format allows.
		const [file] =
			await database.sql`SELECT id FROM stored_file WHERE storage_key = 'files/export-a'`;
		await database.sql`
			INSERT INTO protocol_export (protocol_id, kind, access, file_id, template_version)
			VALUES (${exported}, 'builtin:motions/decision:M-4', 'public', ${file!.id}, 1)`;
		await expect(
			// raw-sql: the same kind and access again, which the unique index must reject.
			database.sql`INSERT INTO protocol_export (protocol_id, kind, access, file_id, template_version) VALUES (${exported}, 'builtin:motions/decision:M-4', 'public', ${file!.id}, 1)`,
		).rejects.toThrow(/protocol_export_unique/);
		await expect(
			// raw-sql: a kind with a space, which the format must reject.
			database.sql`INSERT INTO protocol_export (protocol_id, kind, access, file_id, template_version) VALUES (${exported}, 'two words', 'internal', ${file!.id}, 1)`,
		).rejects.toThrow(/protocol_export_kind/);
		await expect(
			// raw-sql: an access level outside the two, which the check must reject.
			database.sql`INSERT INTO protocol_export (protocol_id, kind, access, file_id, template_version) VALUES (${exported}, 'protocol', 'editorial', ${file!.id}, 1)`,
		).rejects.toThrow(/protocol_export_access/);
		await expect(
			// raw-sql: a template version below one, which the check must reject.
			database.sql`INSERT INTO protocol_export (protocol_id, kind, access, file_id, template_version) VALUES (${exported}, 'protocol', 'public', ${file!.id}, 0)`,
		).rejects.toThrow(/protocol_export_template_version/);
	});

	it("keeps an occasion of a rule once per key, with a result exactly when it ran", async () => {
		const reported = await newProtocol("bm-2027-01-04");
		const add = (key: string, firedAt: string | null, result: string | null) =>
			// raw-sql: rows the constraints must judge, written past the schema's types.
			database.sql`INSERT INTO rule_occurrence (rule, protocol_id, trigger, key, occurred_at, fired_at, result) VALUES ('lock', ${reported}, 'example:quorum/reached', ${key}, now(), ${firedAt}, ${result}::jsonb)`;
		await add("first", null, null);
		await add("second", "2027-01-04T10:00:00Z", "{}");
		await expect(add("first", null, null)).rejects.toThrow(
			/rule_occurrence_protocol_rule_key/,
		);
		await expect(add("", null, null)).rejects.toThrow(/rule_occurrence_key/);
		await expect(add("third", null, "{}")).rejects.toThrow(
			/rule_occurrence_result/,
		);
	});

	it("fires a rule once per protocol", async () => {
		const fired = await newProtocol("bm-2027-01-03");
		await database.sql`
			INSERT INTO rule_run (rule, protocol_id, fired_at, result) VALUES ('remind-chair', ${fired}, now(), '{"sent": 1}')`;
		await expect(
			// raw-sql: the same rule on the same protocol again, which the unique index must reject.
			database.sql`INSERT INTO rule_run (rule, protocol_id, fired_at, result) VALUES ('remind-chair', ${fired}, now(), '{}')`,
		).rejects.toThrow(/rule_run_rule_protocol/);
		await database.sql`DELETE FROM protocol WHERE id = ${fired}`;
		// raw-sql: the runs go with their protocol.
		const [left] =
			await database.sql`SELECT count(*)::int AS n FROM rule_run WHERE protocol_id = ${fired}`;
		expect(left).toEqual({ n: 0 });
	});
});

describe("the relations", () => {
	it("read a protocol with its type, agenda and attachments", async () => {
		const related = await newProtocol("bm-2027-02-01");
		await database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset) VALUES (${related}, 0, 'Welcome', 'welcome', 0)`;
		await database.sql`INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES (${related}, 'Agenda.pdf', 'public', ${await fileId()})`;
		const found = await db.query.protocol.findFirst({
			where: { id: related },
			with: { type: true, agenda: true, attachments: true },
		});
		expect(found?.type.shortName).toBe("BM");
		expect(found?.agenda.map((item) => item.title)).toEqual(["Welcome"]);
		expect(found?.attachments.map((file) => file.name)).toEqual(["Agenda.pdf"]);
	});

	it("reads a meeting type with its protocols", async () => {
		const found = await db.query.meetingType.findFirst({
			where: { id: typeId },
			with: { protocols: { columns: { slug: true } } },
		});
		expect(found?.protocols.length).toBeGreaterThan(0);
	});
});

describe("the protocol schema", () => {
	it("links a protocol to its type and to the users who created and published it", () => {
		expect(
			getTableConfig(protocol).foreignKeys.map((key) => [
				key.reference().foreignTable,
				key.onDelete,
			]),
		).toEqual([
			[meetingType, "no action"],
			[user, "set null"],
			[user, "set null"],
		]);
	});

	it("cascades from a protocol to its parts", () => {
		for (const table of [
			agendaItem,
			protocolAttachment,
			protocolExport,
			protocolTag,
			ruleOccurrence,
			ruleRun,
		]) {
			const toProtocol = getTableConfig(table).foreignKeys.filter(
				(key) => key.reference().foreignTable === protocol,
			);
			expect(toProtocol.map((key) => key.onDelete)).toEqual(["cascade"]);
		}
	});

	it("keeps the stored files that attachments and exports name", () => {
		for (const table of [protocolAttachment, protocolExport]) {
			const toFile = getTableConfig(table).foreignKeys.filter(
				(key) => key.reference().foreignTable === storedFile,
			);
			// The default ("no action"): a stored file in use cannot be deleted by its row alone.
			expect(toFile.map((key) => key.onDelete)).toEqual(["no action"]);
		}
	});

	it("declares the indexes of the protocol tables", () => {
		expect(
			[
				protocol,
				agendaItem,
				protocolAttachment,
				protocolExport,
				ruleRun,
				ruleOccurrence,
			].map((table) =>
				getTableConfig(table)
					.indexes.map((index) => index.config.name)
					.sort(),
			),
		).toEqual([
			["protocol_origin_key", "protocol_type_starts_idx"],
			["agenda_item_anchor"],
			["protocol_attachment_name_lower"],
			["protocol_export_unique"],
			["rule_run_rule_protocol"],
			["rule_occurrence_protocol_rule_key"],
		]);
	});
});
