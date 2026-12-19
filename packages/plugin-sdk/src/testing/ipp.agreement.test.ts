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
