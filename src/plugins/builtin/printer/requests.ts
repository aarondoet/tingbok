/*
 * The IPP requests the printer sends and the parts of the responses it reads (RFC 8011 attribute
 * names). Options map to the job attributes of the request; the response readers answer only what
 * the printer uses.
 */
import {
	decodeMessage,
	encodeRequest,
	ipp,
	type IppAttributes,
	type IppMessage,
	type IppValue,
	OPERATION,
	valueOf,
	valuesOf,
	type DecodedValue,
} from "./ipp.ts";
import type { PrintOptions } from "./options.ts";

const OPERATION_GROUP = "operation" as const;
const JOB_GROUP = "job" as const;
const RESPONSE_JOB_GROUP = 0x02;
const RESPONSE_PRINTER_GROUP = 0x04;

/** The attributes a printer reports for "Test connection". */
export const PRINTER_ATTRIBUTES = [
	"printer-state",
	"printer-state-reasons",
	"document-format-supported",
	"sides-supported",
	"print-color-mode-supported",
	"media-supported",
] as const;

/** The IPP `printer-state` values (RFC 8011). */
export const PRINTER_STATE = { idle: 3, processing: 4, stopped: 5 } as const;

/** The IPP `orientation-requested` values. */
const ORIENTATION = { portrait: 3, landscape: 4 } as const;

/** The IPP `print-quality` values. */
const QUALITY = { draft: 3, normal: 4, high: 5 } as const;

const baseOperation = (printerUri: string, requestingUser: string) => ({
	"attributes-charset": ipp.charset("utf-8"),
	"attributes-natural-language": ipp.language("en"),
	"printer-uri": ipp.uri(printerUri),
	"requesting-user-name": ipp.name(requestingUser),
});

/** The request for the printer's attributes, as "Test connection" reads them. */
export function getPrinterAttributesRequest(
	printerUri: string,
	requestId: number,
): Uint8Array {
	return encodeRequest(OPERATION.getPrinterAttributes, requestId, [
		{
			group: OPERATION_GROUP,
			attributes: {
				"attributes-charset": ipp.charset("utf-8"),
				"attributes-natural-language": ipp.language("en"),
				"printer-uri": ipp.uri(printerUri),
				"requested-attributes": PRINTER_ATTRIBUTES.map((name) =>
					ipp.keyword(name),
				),
			},
		},
	]);
}

/** The page ranges as IPP ranges: `1-3,5` is two ranges. */
export function pageRangeValues(ranges: string) {
	return ranges.split(",").map((part) => {
		const [low, high] = part.split("-").map(Number) as [number, number?];
		return ipp.range(low, high ?? low);
	});
}

/** The job attributes of a print: the options as IPP names them. */
export function jobAttributesOf(options: PrintOptions): IppAttributes {
	const attributes: IppAttributes = {
		copies: ipp.integer(options.copies),
		sides: ipp.keyword(options.sides),
		"print-color-mode": ipp.keyword(options.colorMode),
		media: ipp.keyword(options.media),
		"orientation-requested": ipp.enumeration(ORIENTATION[options.orientation]),
	};
	if (options.pageRanges !== undefined && options.pageRanges !== "") {
		attributes["page-ranges"] = pageRangeValues(options.pageRanges);
	}
	if (options.quality !== undefined) {
		attributes["print-quality"] = ipp.enumeration(QUALITY[options.quality]);
	}
	for (const raw of options.rawIppAttributes ?? []) {
		// An attribute the options already set keeps its value; a raw one only adds what they leave open.
		if (!Object.hasOwn(attributes, raw.name)) {
			attributes[raw.name] = rawIppValue(raw.value);
		}
	}
	return attributes;
}

/** The IPP value of a raw attribute an administrator gave: a boolean, a whole number, or else a keyword. */
export function rawIppValue(text: string): IppValue {
	if (text === "true" || text === "false") return ipp.boolean(text === "true");
	if (/^-?\d+$/.test(text)) return ipp.integer(Number(text));
	return ipp.keyword(text);
}

/** The Print-Job request: the document (a PDF) with the job's name, its user and its options. */
export function printJobRequest(input: {
	printerUri: string;
	requestingUser: string;
	jobName: string;
	options: PrintOptions;
	document: Uint8Array;
	requestId: number;
}): Uint8Array {
	return encodeRequest(
		OPERATION.printJob,
		input.requestId,
		[
			{
				group: OPERATION_GROUP,
				attributes: {
					...baseOperation(input.printerUri, input.requestingUser),
					"job-name": ipp.name(input.jobName),
					"document-format": ipp.mime("application/pdf"),
				},
			},
			{ group: JOB_GROUP, attributes: jobAttributesOf(input.options) },
		],
		input.document,
	);
}

/** The Get-Job-Attributes request for the job the printer named. */
export function getJobAttributesRequest(input: {
	printerUri: string;
	requestingUser: string;
	printerJobId: number;
	requestId: number;
}): Uint8Array {
	return encodeRequest(OPERATION.getJobAttributes, input.requestId, [
		{
			group: OPERATION_GROUP,
			attributes: {
				...baseOperation(input.printerUri, input.requestingUser),
				"job-id": ipp.integer(input.printerJobId),
				"requested-attributes": [ipp.keyword("job-state")],
			},
		},
	]);
}

/** Whether a response is a success: IPP status codes from `0x0400` up are client or server errors. */
export function isSuccess(message: IppMessage): boolean {
	return message.code < 0x0400;
}

/** The printer's job id a Print-Job response names. */
export function printerJobIdOf(message: IppMessage): number | undefined {
	const value = valueOf(message, RESPONSE_JOB_GROUP, "job-id");
	return typeof value === "number" ? value : undefined;
}

/** The job state a response names (RFC 8011 `job-state`), or `undefined` when it names none. */
export function jobStateOf(message: IppMessage): number | undefined {
	const value = valueOf(message, RESPONSE_JOB_GROUP, "job-state");
	return typeof value === "number" ? value : undefined;
}

/** The printer's summary a "Test connection" shows. */
export type PrinterSummary = {
	state: string;
	reasons: string[];
	formats: string[];
	sides: string[];
	colorModes: string[];
	media: string[];
};

const STATE_NAMES: Record<number, string> = {
	[PRINTER_STATE.idle]: "idle",
	[PRINTER_STATE.processing]: "processing",
	[PRINTER_STATE.stopped]: "stopped",
};

function strings(values: DecodedValue[]): string[] {
	return values.filter((value): value is string => typeof value === "string");
}

/** The printer attributes of a Get-Printer-Attributes response. */
export function printerSummaryOf(message: IppMessage): PrinterSummary {
	const state = valueOf(message, RESPONSE_PRINTER_GROUP, "printer-state");
	return {
		state:
			typeof state === "number" ? (STATE_NAMES[state] ?? "unknown") : "unknown",
		reasons: strings(
			valuesOf(message, RESPONSE_PRINTER_GROUP, "printer-state-reasons"),
		),
		formats: strings(
			valuesOf(message, RESPONSE_PRINTER_GROUP, "document-format-supported"),
		),
		sides: strings(
			valuesOf(message, RESPONSE_PRINTER_GROUP, "sides-supported"),
		),
		colorModes: strings(
			valuesOf(message, RESPONSE_PRINTER_GROUP, "print-color-mode-supported"),
		),
		media: strings(
			valuesOf(message, RESPONSE_PRINTER_GROUP, "media-supported"),
		),
	};
}

/** Decodes a response, and returns `undefined` when the bytes are not an IPP message. */
export function responseOf(bytes: Uint8Array): IppMessage | undefined {
	try {
		return decodeMessage(bytes);
	} catch {
		return undefined;
	}
}
