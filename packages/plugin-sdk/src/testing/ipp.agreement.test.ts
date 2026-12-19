/*
 * The testkit's IPP codec (`ipp.ts`, for the fake printer) and the printer plugin's (`src/plugins/builtin/
 * printer/ipp.ts`) must agree: each encodes what the other decodes, byte for byte. A change to one that the
 * other does not follow fails here.
 */
import { describe, expect, it } from "vitest";
import * as printer from "../../../../src/plugins/builtin/printer/ipp.ts";
import * as testkit from "./ipp.ts";

const request = (encode: typeof testkit.encodeRequest) =>
	encode(
		printer.OPERATION.printJob,
		42,
		[
			{
				group: "operation",
				attributes: {
					"attributes-charset": testkit.ipp.charset("utf-8"),
					"attributes-natural-language": testkit.ipp.charset("en"),
					"requesting-user-name": testkit.ipp.name("Pia Printer"),
					"job-name": testkit.ipp.name("Agenda: first item"),
				},
			},
			{
				group: "job",
				attributes: {
					copies: testkit.ipp.integer(2),
					sides: testkit.ipp.keyword("two-sided-long-edge"),
					"media-col-supported": [
						testkit.ipp.boolean(true),
						testkit.ipp.range(1, 9),
					],
				},
			},
		],
		new Uint8Array([0x25, 0x50, 0x44, 0x46]),
	);

describe("the testkit's IPP codec agrees with the printer's", () => {
	it("encodes the same bytes for the same request", () => {
		expect(request(testkit.encodeRequest)).toEqual(
			request(printer.encodeRequest),
		);
	});

	it("decodes a request of either codec to the same message", () => {
		const bytes = request(printer.encodeRequest);
		expect(testkit.decodeMessage(bytes)).toEqual(printer.decodeMessage(bytes));
	});

	it("decodes the document data of a request the same way", () => {
		const bytes = request(testkit.encodeRequest);
		expect(printer.decodeMessage(bytes).data).toEqual(
			testkit.decodeMessage(bytes).data,
		);
	});

	it("reads the same job state constants and operation codes", () => {
		expect(testkit.OPERATION).toEqual(printer.OPERATION);
		expect(testkit.JOB_STATE).toEqual(printer.JOB_STATE);
	});
});

/** A message with the header of a request (version 2.0, operation 0x000b, id 1), then the given bytes and the end tag. */
const raw = (...parts: number[][]): Uint8Array =>
	new Uint8Array([2, 0, 0, 11, 0, 0, 0, 1, 1, ...parts.flat(), 3]);

/** An attribute: its value tag, its name and its value, with the lengths RFC 8010 gives them. */
const attribute = (tag: number, name: string, value: number[]): number[] => [
	tag,
	0,
	name.length,
	...[...name].map((char) => char.charCodeAt(0)),
	0,
	value.length,
	...value,
];

describe("every helper and value of the codec agrees with the printer's", () => {
	it("encodes the same bytes for every value type", () => {
		const every = (encode: typeof testkit.encodeRequest) =>
			encode(0x0002, 9, [
				{
					group: "operation",
					attributes: {
						"document-uri": testkit.ipp.uri("https://example.org/doc"),
						"document-format": testkit.ipp.mime("application/pdf"),
						"natural-language": testkit.ipp.language("de"),
						"printer-state": testkit.ipp.enumeration(3),
						"ids-enabled": testkit.ipp.boolean(false),
						"page-ranges": testkit.ipp.range(1, 4),
					},
				},
			]);
		expect(every(testkit.encodeRequest)).toEqual(every(printer.encodeRequest));
		const bytes = every(printer.encodeRequest);
		expect(testkit.decodeMessage(bytes)).toEqual(printer.decodeMessage(bytes));
	});

	it("reads the same values and request ids from a message", () => {
		const bytes = request(printer.encodeRequest);
		const decoded = testkit.decodeMessage(bytes);
		expect(testkit.valuesOf(decoded, 0x01, "job-name")).toEqual(
			printer.valuesOf(printer.decodeMessage(bytes), 0x01, "job-name"),
		);
		expect(testkit.valueOf(decoded, 0x01, "job-name")).toEqual(
			printer.valueOf(printer.decodeMessage(bytes), 0x01, "job-name"),
		);
		expect(testkit.valuesOf(decoded, 0x01, "absent")).toEqual([]);
		expect(testkit.valueOf(decoded, 0x01, "absent")).toBeUndefined();
		expect(testkit.newRequestId(() => 0.5)).toBe(
			printer.newRequestId(() => 0.5),
		);
		const random = testkit.newRequestId();
		expect(random).toBeGreaterThanOrEqual(1);
		expect(random).toBeLessThanOrEqual(0x7fffffff);
	});

	it("skips a value of a type it does not read, and reads the rest the same way", () => {
		const bytes = raw(
			attribute(0x7f, "unknown", [1]),
			attribute(0x21, "copies", [0, 0, 0, 2]),
		);
		expect(testkit.decodeMessage(bytes)).toEqual(printer.decodeMessage(bytes));
		expect(testkit.valueOf(testkit.decodeMessage(bytes), 0x01, "copies")).toBe(
			2,
		);
	});

	it("finds no values in a group the message does not have, as the printer's does", () => {
		const decoded = testkit.decodeMessage(request(printer.encodeRequest));
		expect(testkit.valuesOf(decoded, 0x09, "job-name")).toEqual([]);
	});

	it("refuses a message too short for its header, and one without an end tag", () => {
		const short = new Uint8Array(8);
		const unterminated = new Uint8Array([2, 0, 0, 11, 0, 0, 0, 1, 1]);
		for (const [message, bytes] of [
			["Message too short", short],
			["No end tag", unterminated],
		] as const) {
			expect(() => testkit.decodeMessage(bytes)).toThrow(message);
			expect(() => printer.decodeMessage(bytes)).toThrow(message);
		}
	});

	it("refuses the same malformed messages", () => {
		const malformed: [string, Uint8Array][] = [
			["Bad integer", raw(attribute(0x21, "ab", [0, 1]))],
			[
				"A value outside a group",
				new Uint8Array([
					2,
					0,
					0,
					11,
					0,
					0,
					0,
					1,
					...attribute(0x21, "ab", [0, 0, 0, 1]),
					3,
				]),
			],
			["A value without a name", raw(attribute(0x21, "", [0, 0, 0, 1]))],
			["Bad integer", raw(attribute(0x23, "ab", [0, 1]))],
			["Bad boolean", raw(attribute(0x22, "ab", [0, 1]))],
			["Bad range", raw(attribute(0x33, "ab", [0, 0, 0, 1]))],
		];
		for (const [message, bytes] of malformed) {
			expect(() => testkit.decodeMessage(bytes)).toThrow(
				testkit.IppFormatError,
			);
			expect(() => testkit.decodeMessage(bytes)).toThrow(message);
			expect(() => printer.decodeMessage(bytes)).toThrow(message);
		}
	});
});
