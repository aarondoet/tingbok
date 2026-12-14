import { describe, expect, it } from "vitest";
import {
	decodeMessage,
	encodeRequest,
	IppFormatError,
	ipp,
	newRequestId,
	OPERATION,
	valueOf,
	valuesOf,
} from "./ipp.ts";

const GROUP_OPERATION = 0x01;
const GROUP_JOB = 0x02;
const GROUP_PRINTER = 0x04;

describe("encodeRequest and decodeMessage", () => {
	it("round-trips a Print-Job request with its groups, values and document", () => {
		const document = new TextEncoder().encode("%PDF-1.7 test");
		const bytes = encodeRequest(
			OPERATION.printJob,
			42,
			[
				{
					group: "operation",
					attributes: {
						"attributes-charset": ipp.charset("utf-8"),
						"attributes-natural-language": ipp.language("en"),
						"printer-uri": ipp.uri("ipp://printer.example/ipp/print"),
						"requesting-user-name": ipp.name("Dora Ötsch"),
						"document-format": ipp.mime("application/pdf"),
					},
				},
				{
					group: "job",
					attributes: {
						copies: ipp.integer(2),
						sides: ipp.keyword("two-sided-long-edge"),
						"print-quality": ipp.enumeration(5),
						"page-ranges": ipp.range(1, 3),
						"print-color-mode": ipp.keyword("monochrome"),
						"multi-values": [ipp.keyword("a"), ipp.keyword("b")],
						flag: ipp.boolean(true),
					},
				},
			],
			document,
		);
		const message = decodeMessage(bytes);
		expect(message).toMatchObject({
			versionMajor: 1,
			versionMinor: 1,
			code: OPERATION.printJob,
			requestId: 42,
		});
		expect(message.groups.map((group) => group.group)).toEqual([
			GROUP_OPERATION,
			GROUP_JOB,
		]);
		expect(valueOf(message, GROUP_OPERATION, "requesting-user-name")).toBe(
			"Dora Ötsch",
		);
		expect(valueOf(message, GROUP_OPERATION, "printer-uri")).toBe(
			"ipp://printer.example/ipp/print",
		);
		expect(valueOf(message, GROUP_JOB, "copies")).toBe(2);
		expect(valueOf(message, GROUP_JOB, "print-quality")).toBe(5);
		expect(valueOf(message, GROUP_JOB, "page-ranges")).toEqual([1, 3]);
		expect(valueOf(message, GROUP_JOB, "flag")).toBe(true);
		expect(valuesOf(message, GROUP_JOB, "multi-values")).toEqual(["a", "b"]);
		expect(new TextDecoder().decode(message.data)).toBe("%PDF-1.7 test");
	});

	it("encodes a message without groups or data", () => {
		const message = decodeMessage(
			encodeRequest(OPERATION.getPrinterAttributes, 1, []),
		);
		expect(message.groups).toEqual([]);
		expect(message.data).toHaveLength(0);
	});

	it("reads a response: its status code, its job group and an unknown value type it skips", () => {
		// A response with a value of tag 0x7f (not one this decoder reads), then job-id and job-state.
		const unknown = [0x7f, 0, 3, 0x78, 0x78, 0x78, 0, 0];
		const bytes = Uint8Array.from([
			1,
			1,
			0,
			0,
			0,
			0,
			0,
			9,
			GROUP_OPERATION,
			0x47,
			0,
			18,
			...new TextEncoder().encode("attributes-charset"),
			0,
			5,
			...new TextEncoder().encode("utf-8"),
			GROUP_JOB,
			...unknown,
			0x21,
			0,
			6,
			...new TextEncoder().encode("job-id"),
			0,
			4,
			0,
			0,
			0,
			7,
			0x23,
			0,
			9,
			...new TextEncoder().encode("job-state"),
			0,
			4,
			0,
			0,
			0,
			9,
			0x03,
		]);
		const message = decodeMessage(bytes);
		expect(message.code).toBe(0);
		expect(message.requestId).toBe(9);
		expect(valueOf(message, GROUP_JOB, "job-id")).toBe(7);
		expect(valueOf(message, GROUP_JOB, "job-state")).toBe(9);
		expect(valueOf(message, GROUP_OPERATION, "attributes-charset")).toBe(
			"utf-8",
		);
	});

	it("answers no value for a group or an attribute that is not there", () => {
		const message = decodeMessage(encodeRequest(OPERATION.printJob, 1, []));
		expect(valueOf(message, GROUP_PRINTER, "printer-state")).toBeUndefined();
		expect(valuesOf(message, GROUP_PRINTER, "printer-state")).toEqual([]);
	});

	it("refuses a message that is too short, has no end tag or breaks the value layout", () => {
		expect(() => decodeMessage(new Uint8Array(4))).toThrow(IppFormatError);
		// Header only, no end tag.
		expect(() =>
			decodeMessage(Uint8Array.from([1, 1, 0, 1, 0, 0, 0, 1, 1])),
		).toThrow(/No end tag/);
		// A value before any group.
		expect(() =>
			decodeMessage(
				Uint8Array.from([
					1, 1, 0, 1, 0, 0, 0, 1, 0x21, 0, 1, 0x61, 0, 4, 0, 0, 0, 1, 3,
				]),
			),
		).toThrow(/outside a group/);
		// An additional value with no preceding named attribute.
		expect(() =>
			decodeMessage(
				Uint8Array.from([
					1, 1, 0, 1, 0, 0, 0, 1, 1, 0x21, 0, 0, 0, 4, 0, 0, 0, 1, 3,
				]),
			),
		).toThrow(/without a name/);
		// An integer of the wrong length.
		expect(() =>
			decodeMessage(
				Uint8Array.from([
					1, 1, 0, 1, 0, 0, 0, 1, 1, 0x21, 0, 1, 0x61, 0, 2, 0, 1, 3,
				]),
			),
		).toThrow(/Bad integer/);
	});

	it("refuses a boolean and a range of the wrong length", () => {
		expect(() =>
			decodeMessage(
				Uint8Array.from([
					1, 1, 0, 1, 0, 0, 0, 1, 1, 0x22, 0, 1, 0x61, 0, 2, 0, 1, 3,
				]),
			),
		).toThrow(/Bad boolean/);
		expect(() =>
			decodeMessage(
				Uint8Array.from([
					1, 1, 0, 1, 0, 0, 0, 1, 1, 0x33, 0, 1, 0x61, 0, 2, 0, 1, 3,
				]),
			),
		).toThrow(/Bad range/);
	});

	it("draws a new request id between 1 and 2^31 - 1", () => {
		expect(newRequestId(() => 0)).toBe(1);
		expect(newRequestId(() => 0.999999)).toBeLessThanOrEqual(0x7fffffff);
		expect(newRequestId()).toBeGreaterThanOrEqual(1);
	});
});

describe("boolean attributes", () => {
	it("round-trips false as well as true", () => {
		const bytes = encodeRequest(OPERATION.printJob, 1, [
			{
				group: "operation",
				attributes: { yes: ipp.boolean(true), no: ipp.boolean(false) },
			},
		]);
		const message = decodeMessage(bytes);
		expect(valueOf(message, 0x01, "yes")).toBe(true);
		expect(valueOf(message, 0x01, "no")).toBe(false);
	});
});
