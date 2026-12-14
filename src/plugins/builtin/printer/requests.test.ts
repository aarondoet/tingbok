import { describe, expect, it } from "vitest";
import {
	decodeMessage,
	encodeRequest,
	ipp,
	OPERATION,
	valueOf,
	valuesOf,
} from "./ipp.ts";
import {
	getJobAttributesRequest,
	jobAttributesOf,
	rawIppValue,
	getPrinterAttributesRequest,
	isSuccess,
	jobStateOf,
	pageRangeValues,
	printJobRequest,
	printerJobIdOf,
	printerSummaryOf,
	responseOf,
} from "./requests.ts";
import { BUILT_IN_DEFAULTS } from "./options.ts";

const URI = "ipp://printer.example/ipp/print";
const OP = 0x01;
const JOB = 0x02;

describe("printJobRequest", () => {
	it("sends the document with the user, the job name and every option as its IPP attribute", () => {
		const document = new TextEncoder().encode("%PDF");
		const message = decodeMessage(
			printJobRequest({
				printerUri: URI,
				requestingUser: "Dora",
				jobName: "Board 2027-01-02",
				options: {
					...BUILT_IN_DEFAULTS,
					copies: 2,
					sides: "two-sided-long-edge",
					colorMode: "monochrome",
					orientation: "landscape",
					pageRanges: "1-3,5",
					quality: "high",
				},
				document,
				requestId: 7,
			}),
		);
		expect(message.code).toBe(OPERATION.printJob);
		expect(message.requestId).toBe(7);
		expect(valueOf(message, OP, "printer-uri")).toBe(URI);
		expect(valueOf(message, OP, "requesting-user-name")).toBe("Dora");
		expect(valueOf(message, OP, "job-name")).toBe("Board 2027-01-02");
		expect(valueOf(message, OP, "document-format")).toBe("application/pdf");
		expect(valueOf(message, JOB, "copies")).toBe(2);
		expect(valueOf(message, JOB, "sides")).toBe("two-sided-long-edge");
		expect(valueOf(message, JOB, "print-color-mode")).toBe("monochrome");
		expect(valueOf(message, JOB, "media")).toBe("iso_a4_210x297mm");
		expect(valueOf(message, JOB, "orientation-requested")).toBe(4);
		expect(valuesOf(message, JOB, "page-ranges")).toEqual([
			[1, 3],
			[5, 5],
		]);
		expect(valueOf(message, JOB, "print-quality")).toBe(5);
		expect(new TextDecoder().decode(message.data)).toBe("%PDF");
	});

	it("leaves out the page ranges and the quality when they are not set", () => {
		const message = decodeMessage(
			printJobRequest({
				printerUri: URI,
				requestingUser: "Dora",
				jobName: "x",
				options: { ...BUILT_IN_DEFAULTS, pageRanges: "", quality: undefined },
				document: new Uint8Array(),
				requestId: 1,
			}),
		);
		expect(valueOf(message, JOB, "page-ranges")).toBeUndefined();
		expect(valueOf(message, JOB, "print-quality")).toBeUndefined();
		expect(valueOf(message, JOB, "orientation-requested")).toBe(3);
	});
});

describe("the other requests", () => {
	it("asks for the printer's attributes by name", () => {
		const message = decodeMessage(getPrinterAttributesRequest(URI, 3));
		expect(message.code).toBe(OPERATION.getPrinterAttributes);
		expect(valuesOf(message, OP, "requested-attributes")).toContain(
			"printer-state",
		);
		expect(valuesOf(message, OP, "requested-attributes")).toHaveLength(6);
	});

	it("asks for a job's state by the printer's job id", () => {
		const message = decodeMessage(
			getJobAttributesRequest({
				printerUri: URI,
				requestingUser: "Dora",
				printerJobId: 12,
				requestId: 4,
			}),
		);
		expect(message.code).toBe(OPERATION.getJobAttributes);
		expect(valueOf(message, OP, "job-id")).toBe(12);
		expect(valuesOf(message, OP, "requested-attributes")).toEqual([
			"job-state",
		]);
	});

	it("splits page ranges into IPP ranges, a single page as a range of one", () => {
		expect(pageRangeValues("2")).toEqual([ipp.range(2, 2)]);
		expect(pageRangeValues("1-3,7-9")).toEqual([
			ipp.range(1, 3),
			ipp.range(7, 9),
		]);
	});
});

describe("the responses", () => {
	it("reads the printer's summary from a Get-Printer-Attributes response", () => {
		const bytes = encodeRequest(0, 1, [
			{
				group: "printer",
				attributes: {
					"printer-state": ipp.enumeration(3),
					"printer-state-reasons": [
						ipp.keyword("none"),
						ipp.keyword("media-low-warning"),
					],
					"document-format-supported": [
						ipp.mime("application/pdf"),
						ipp.mime("text/plain"),
					],
					"sides-supported": [ipp.keyword("one-sided")],
					"print-color-mode-supported": [ipp.keyword("color")],
					"media-supported": [ipp.keyword("iso_a4_210x297mm")],
				},
			},
		]);
		const summary = printerSummaryOf(decodeMessage(bytes));
		expect(summary).toEqual({
			state: "idle",
			reasons: ["none", "media-low-warning"],
			formats: ["application/pdf", "text/plain"],
			sides: ["one-sided"],
			colorModes: ["color"],
			media: ["iso_a4_210x297mm"],
		});
	});

	it("reports an unknown printer state and missing attributes as empty", () => {
		const empty = printerSummaryOf(decodeMessage(encodeRequest(0, 1, [])));
		expect(empty).toEqual({
			state: "unknown",
			reasons: [],
			formats: [],
			sides: [],
			colorModes: [],
			media: [],
		});
		const stopped = printerSummaryOf(
			decodeMessage(
				encodeRequest(0, 1, [
					{
						group: "printer",
						attributes: { "printer-state": ipp.enumeration(99) },
					},
				]),
			),
		);
		expect(stopped.state).toBe("unknown");
	});

	it("reads the job id and the job state of a response, and the success of its status", () => {
		const bytes = encodeRequest(0, 1, [
			{
				group: "job",
				attributes: {
					"job-id": ipp.integer(42),
					"job-state": ipp.enumeration(9),
				},
			},
		]);
		const message = decodeMessage(bytes);
		expect(printerJobIdOf(message)).toBe(42);
		expect(jobStateOf(message)).toBe(9);
		expect(isSuccess(message)).toBe(true);
		expect(
			printerJobIdOf(decodeMessage(encodeRequest(0, 1, []))),
		).toBeUndefined();
		expect(jobStateOf(decodeMessage(encodeRequest(0, 1, [])))).toBeUndefined();
	});

	it("treats a status from 0x0400 on as an error and a message that is not IPP as no response", () => {
		const failed = decodeMessage(
			Uint8Array.from([1, 1, 0x04, 0x00, 0, 0, 0, 1, 3]),
		);
		expect(isSuccess(failed)).toBe(false);
		expect(responseOf(new Uint8Array([1, 2, 3]))).toBeUndefined();
		expect(responseOf(encodeRequest(0, 1, []))).toBeDefined();
	});
});

describe("rawIppValue", () => {
	it("sends true and false as booleans", () => {
		expect(rawIppValue("true")).toEqual(ipp.boolean(true));
		expect(rawIppValue("false")).toEqual(ipp.boolean(false));
	});

	it("sends whole numbers, negative ones too, as integers", () => {
		expect(rawIppValue("50")).toEqual(ipp.integer(50));
		expect(rawIppValue("-3")).toEqual(ipp.integer(-3));
	});

	it("sends anything else as a keyword", () => {
		expect(rawIppValue("no-hold")).toEqual(ipp.keyword("no-hold"));
		expect(rawIppValue("1.5")).toEqual(ipp.keyword("1.5"));
	});
});

describe("jobAttributesOf with raw attributes", () => {
	it("adds each raw attribute with its IPP type", () => {
		const attributes = jobAttributesOf({
			...BUILT_IN_DEFAULTS,
			rawIppAttributes: [
				{ name: "x-test-flag", value: "true" },
				{ name: "job-priority", value: "50" },
				{ name: "job-hold-until", value: "no-hold" },
			],
		});
		expect(attributes["x-test-flag"]).toEqual(ipp.boolean(true));
		expect(attributes["job-priority"]).toEqual(ipp.integer(50));
		expect(attributes["job-hold-until"]).toEqual(ipp.keyword("no-hold"));
	});

	it("does not replace an attribute the print options already set", () => {
		const attributes = jobAttributesOf({
			...BUILT_IN_DEFAULTS,
			copies: 2,
			rawIppAttributes: [{ name: "copies", value: "9" }],
		});
		expect(attributes.copies).toEqual(ipp.integer(2));
	});
});
