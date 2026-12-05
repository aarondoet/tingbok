import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { CSV_HEADER, csvField, csvLine } from "./csv.ts";

describe("CSV fields", () => {
	it("leaves plain text and numbers as they are", () => {
		expect(csvField("core:auth.login")).toBe("core:auth.login");
		expect(csvField(42)).toBe("42");
	});

	it("writes nothing for a missing value", () => {
		expect(csvField(null)).toBe("");
		expect(csvField(undefined)).toBe("");
	});

	it("quotes a field with a separator, a quote or a line break, doubling quotes", () => {
		expect(csvField("a,b")).toBe('"a,b"');
		expect(csvField('say "hi"')).toBe('"say ""hi"""');
		expect(csvField("one\ntwo")).toBe('"one\ntwo"');
		expect(csvField("one\r\ntwo")).toBe('"one\r\ntwo"');
	});

	it("neutralises a value that a spreadsheet would run as a formula", () => {
		expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
		expect(csvField("+1")).toBe("'+1");
		expect(csvField("-1")).toBe("'-1");
		expect(csvField("@sum")).toBe("'@sum");
		expect(csvField("\tcell")).toBe("'\tcell");
		expect(csvField("\rcell")).toBe('"\'\rcell"');
	});
});

describe("CSV lines", () => {
	const entry = {
		seq: 7,
		at: Temporal.Instant.from("2026-12-05T10:00:00Z"),
		actorKind: "user",
		actorId: "u1",
		action: "core:audit.read",
		targetKind: null,
		targetId: null,
		metadata: { note: "a,b" },
		ip: "192.0.2.1",
		userAgent: null,
		requestId: null,
		prevHash: "0".repeat(64),
		hash: "f".repeat(64),
	};

	it("has the columns of the header, in order, with the metadata as JSON", () => {
		expect(CSV_HEADER.split(",")).toHaveLength(13);
		expect(csvLine(entry)).toBe(
			`7,2026-12-05T10:00:00Z,user,u1,core:audit.read,,,"{""note"":""a,b""}",192.0.2.1,,,${"0".repeat(64)},${"f".repeat(64)}\r\n`,
		);
	});
});
