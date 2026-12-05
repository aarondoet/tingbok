import { isHttpError } from "@sveltejs/kit";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { auditFilterOf, auditWhere, parseAuditQuery } from "./query.ts";

useLocale("en");

const params = (text: string) => new URLSearchParams(text);

describe("the audit query", () => {
	it("reads blank fields as no filter", () => {
		const query = parseAuditQuery(params(""));
		expect(query).toMatchObject({
			actor: "",
			action: "",
			target: "",
			from: "",
			to: "",
			before: "",
			entry: "",
		});
		expect(auditFilterOf(query)).toEqual({});
	});

	it("reads every filter, with trimmed text and calendar days", () => {
		const query = parseAuditQuery(
			params(
				"actor=token&action=%20core:auth.login%20&target=t1&from=2026-12-01&to=2026-12-05",
			),
		);
		expect(auditFilterOf(query)).toEqual({
			actor: "token",
			action: "core:auth.login",
			target: "t1",
			from: Temporal.PlainDate.from("2026-12-01"),
			to: Temporal.PlainDate.from("2026-12-05"),
		});
	});

	it("refuses values it cannot use with a 400 and a message", () => {
		for (const bad of [
			"actor=robot",
			"from=2026-13-40",
			"before=0",
			"before=abc",
			"entry=not-a-uuid",
		]) {
			let thrown: unknown;
			try {
				parseAuditQuery(params(bad));
			} catch (error) {
				thrown = error;
			}
			expect(isHttpError(thrown), bad).toBe(true);
			expect(thrown).toMatchObject({ status: 400 });
		}
	});

	it("keeps the page position and the entry out of the filter", () => {
		const query = parseAuditQuery(
			params(
				"action=core:auth.login&before=40&entry=0196c3a4-1111-7000-8000-000000000000",
			),
		);
		expect(query.before).toBe("40");
		expect(query.entry).toBe("0196c3a4-1111-7000-8000-000000000000");
		expect(auditFilterOf(query)).toEqual({ action: "core:auth.login" });
	});
});

describe("the audit where clause", () => {
	it("is empty for no filter", () => {
		expect(auditWhere({}, "UTC")).toEqual({});
	});

	it("maps each filter to its column", () => {
		expect(
			auditWhere(
				{ actor: "user", action: "core:x.y", target: "t1" },
				"UTC",
				12,
			),
		).toEqual({
			actorKind: "user",
			action: "core:x.y",
			targetId: "t1",
			seq: { lt: 12 },
		});
	});

	it("covers both days of a date range in the instance zone", () => {
		const where = auditWhere(
			{
				from: Temporal.PlainDate.from("2026-12-05"),
				to: Temporal.PlainDate.from("2026-12-05"),
			},
			"Europe/Berlin",
		);
		expect(where).toEqual({
			at: {
				gte: Temporal.Instant.from("2026-12-04T23:00:00Z"),
				lt: Temporal.Instant.from("2026-12-05T23:00:00Z"),
			},
		});
	});

	it("follows daylight saving: the day of the spring change is 23 hours long", () => {
		// Europe/Berlin changed to summer time on 2027-03-28, so that day starts an hour later in UTC
		// than the day before and is one hour shorter.
		const where = auditWhere(
			{
				from: Temporal.PlainDate.from("2027-03-28"),
				to: Temporal.PlainDate.from("2027-03-28"),
			},
			"Europe/Berlin",
		) as { at: { gte: Temporal.Instant; lt: Temporal.Instant } };
		const hours =
			(where.at.lt.epochMilliseconds - where.at.gte.epochMilliseconds) /
			3_600_000;
		expect(hours).toBe(23);
	});

	it("uses an open lower bound when only the end day is given", () => {
		const where = auditWhere(
			{ to: Temporal.PlainDate.from("2026-12-05") },
			"UTC",
		);
		expect(where).toEqual({
			at: { lt: Temporal.Instant.from("2026-12-06T00:00:00Z") },
		});
	});
});
