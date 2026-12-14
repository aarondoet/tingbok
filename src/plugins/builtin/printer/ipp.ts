/*
 * The IPP/2.0 wire format of RFC 8010: an encoder for requests and a decoder for requests and
 * responses. No IPP library is a dependency here (see `docs/dependencies.md`): the operations this
 * plugin sends are few, and their attributes are fixed by the spec.
 */

/** The IPP operations the printer uses. */
export const OPERATION = {
	printJob: 0x0002,
	getJobAttributes: 0x0009,
	getPrinterAttributes: 0x000b,
} as const;

/** The status codes a response may carry; anything from `0x0400` up is an error. */
export const STATUS_OK = 0x0000;

/** The job states of IPP's `job-state` (RFC 8011). */
export const JOB_STATE = {
	pending: 3,
	pendingHeld: 4,
	processing: 5,
	processingStopped: 6,
	canceled: 7,
	aborted: 8,
	completed: 9,
} as const;

/** One value of an attribute, with its IPP value tag. */
export type IppValue =
	| { tag: "integer" | "enum"; value: number }
	| { tag: "boolean"; value: boolean }
	| { tag: "rangeOfInteger"; value: [number, number] }
	| {
			tag:
				| "keyword"
				| "uri"
				| "charset"
				| "naturalLanguage"
				| "mimeMediaType"
				| "nameWithoutLanguage"
				| "textWithoutLanguage";
			value: string;
	  };

/** The attributes of one group, by name. A name with several values holds an array. */
export type IppAttributes = Record<string, IppValue | IppValue[]>;

/** The group tags of RFC 8010 that the messages use. */
const GROUP_TAG = {
	operation: 0x01,
	job: 0x02,
	printer: 0x04,
	end: 0x03,
} as const;

const VALUE_TAG: Record<IppValue["tag"], number> = {
	integer: 0x21,
	boolean: 0x22,
	enum: 0x23,
	rangeOfInteger: 0x33,
	textWithoutLanguage: 0x41,
	nameWithoutLanguage: 0x42,
	keyword: 0x44,
	uri: 0x45,
	charset: 0x47,
	naturalLanguage: 0x48,
	mimeMediaType: 0x49,
};

const TAG_TYPE = new Map<number, IppValue["tag"]>(
	Object.entries(VALUE_TAG).map(([name, tag]) => [
		tag,
		name as IppValue["tag"],
	]),
);

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export const ipp = {
	integer: (value: number): IppValue => ({ tag: "integer", value }),
	enumeration: (value: number): IppValue => ({ tag: "enum", value }),
	boolean: (value: boolean): IppValue => ({ tag: "boolean", value }),
	range: (low: number, high: number): IppValue => ({
		tag: "rangeOfInteger",
		value: [low, high],
	}),
	keyword: (value: string): IppValue => ({ tag: "keyword", value }),
	uri: (value: string): IppValue => ({ tag: "uri", value }),
	text: (value: string): IppValue => ({ tag: "textWithoutLanguage", value }),
	name: (value: string): IppValue => ({ tag: "nameWithoutLanguage", value }),
	mime: (value: string): IppValue => ({ tag: "mimeMediaType", value }),
	charset: (value: string): IppValue => ({ tag: "charset", value }),
	language: (value: string): IppValue => ({ tag: "naturalLanguage", value }),
};

/** A group of a message to encode: its tag and attributes, in order. */
export type IppGroupInput = {
	group: "operation" | "job" | "printer";
	attributes: IppAttributes;
};

/** The bytes of one value (the length field is written by the caller). */
function valueBytes(value: IppValue): Uint8Array {
	switch (value.tag) {
		case "integer":
		case "enum": {
			const bytes = new Uint8Array(4);
			new DataView(bytes.buffer).setInt32(0, value.value);
			return bytes;
		}
		case "boolean":
			return Uint8Array.of(value.value ? 1 : 0);
		case "rangeOfInteger": {
			const bytes = new Uint8Array(8);
			const view = new DataView(bytes.buffer);
			view.setInt32(0, value.value[0]);
			view.setInt32(4, value.value[1]);
			return bytes;
		}
		default:
			return encoder.encode(value.value);
	}
}

/** Writes one attribute: its first value carries the name, further values have an empty name. */
function attributeBytes(name: string, values: IppValue[]): Uint8Array[] {
	const parts: Uint8Array[] = [];
	values.forEach((value, index) => {
		const encodedName = encoder.encode(index === 0 ? name : "");
		const data = valueBytes(value);
		const head = new Uint8Array(3 + encodedName.byteLength + 2);
		const view = new DataView(head.buffer);
		head[0] = VALUE_TAG[value.tag];
		view.setUint16(1, encodedName.byteLength);
		head.set(encodedName, 3);
		view.setUint16(3 + encodedName.byteLength, data.byteLength);
		parts.push(head, data);
	});
	return parts;
}

/**
 * Encodes a request: the version, the operation and the request id, the groups in order, the end
 * tag and the document data that follows it.
 */
export function encodeRequest(
	operation: number,
	requestId: number,
	groups: IppGroupInput[],
	data: Uint8Array = new Uint8Array(0),
): Uint8Array {
	const parts: Uint8Array[] = [];
	const header = new Uint8Array(8);
	const view = new DataView(header.buffer);
	header[0] = 1; // version 1.1
	header[1] = 1;
	view.setUint16(2, operation);
	view.setUint32(4, requestId);
	parts.push(header);
	for (const { group, attributes } of groups) {
		parts.push(Uint8Array.of(GROUP_TAG[group]));
		for (const [name, value] of Object.entries(attributes)) {
			const values = Array.isArray(value) ? value : [value];
			parts.push(...attributeBytes(name, values));
		}
	}
	parts.push(Uint8Array.of(GROUP_TAG.end), data);
	const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

/** A decoded value: the tag's Javascript type. */
export type DecodedValue = number | boolean | string | [number, number];

/** A decoded attribute: its name and every value it has. */
export type DecodedGroup = {
	group: number;
	attributes: Record<string, { tag: string; values: DecodedValue[] }>;
};

/** A decoded message: a request or a response. */
export type IppMessage = {
	versionMajor: number;
	versionMinor: number;
	/** The operation of a request, the status code of a response. */
	code: number;
	requestId: number;
	groups: DecodedGroup[];
	/** The document data after the end tag. */
	data: Uint8Array;
};

/** A message that does not follow RFC 8010. */
export class IppFormatError extends Error {
	override name = "IppFormatError";
}

function decodeValue(tag: string, bytes: Uint8Array): DecodedValue {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	switch (tag) {
		case "integer":
		case "enum":
			if (bytes.byteLength !== 4) throw new IppFormatError("Bad integer");
			return view.getInt32(0);
		case "boolean":
			if (bytes.byteLength !== 1) throw new IppFormatError("Bad boolean");
			return bytes[0] !== 0;
		case "rangeOfInteger":
			if (bytes.byteLength !== 8) throw new IppFormatError("Bad range");
			return [view.getInt32(0), view.getInt32(4)];
		default:
			return decoder.decode(bytes);
	}
}

/** Decodes a request or a response. Throws `IppFormatError` for anything else. */
export function decodeMessage(bytes: Uint8Array): IppMessage {
	if (bytes.byteLength < 9) throw new IppFormatError("Message too short");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const message: IppMessage = {
		versionMajor: bytes[0]!,
		versionMinor: bytes[1]!,
		code: view.getUint16(2),
		requestId: view.getUint32(4),
		groups: [],
		data: new Uint8Array(0),
	};
	let offset = 8;
	let current: DecodedGroup | undefined;
	let lastName: string | undefined;
	for (;;) {
		if (offset >= bytes.byteLength) throw new IppFormatError("No end tag");
		const tag = bytes[offset]!;
		offset += 1;
		if (tag === GROUP_TAG.end) break;
		if (tag < 0x10) {
			current = { group: tag, attributes: {} };
			message.groups.push(current);
			lastName = undefined;
			continue;
		}
		if (current === undefined)
			throw new IppFormatError("A value outside a group");
		const type = TAG_TYPE.get(tag);
		const nameLength = view.getUint16(offset);
		offset += 2;
		const name = decoder.decode(bytes.subarray(offset, offset + nameLength));
		offset += nameLength;
		const valueLength = view.getUint16(offset);
		offset += 2;
		const data = bytes.subarray(offset, offset + valueLength);
		offset += valueLength;
		if (type === undefined) {
			// A value of a type this decoder does not read: skipped.
			continue;
		}
		const value = decodeValue(type, data);
		if (name === "") {
			if (lastName === undefined)
				throw new IppFormatError("A value without a name");
			current.attributes[lastName]!.values.push(value);
		} else {
			current.attributes[name] = { tag: type, values: [value] };
			lastName = name;
		}
	}
	message.data = bytes.subarray(offset);
	return message;
}

/** The values of one attribute in a group of a decoded message, or none. */
export function valuesOf(
	message: IppMessage,
	group: number,
	name: string,
): DecodedValue[] {
	for (const candidate of message.groups) {
		if (candidate.group !== group) continue;
		return candidate.attributes[name]?.values ?? [];
	}
	return [];
}

/** A single value of an attribute, or `undefined` when there is none. */
export function valueOf(
	message: IppMessage,
	group: number,
	name: string,
): DecodedValue | undefined {
	return valuesOf(message, group, name)[0];
}

/** The attribute group tags of the response, for `valueOf`. */
export const RESPONSE_GROUP = GROUP_TAG;

/** A random request id, between 1 and 2^31. */
export function newRequestId(random: () => number = Math.random): number {
	return 1 + Math.floor(random() * 0x7fffffff);
}
