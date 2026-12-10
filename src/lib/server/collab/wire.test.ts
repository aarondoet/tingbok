import * as decoding from "lib0/decoding";
import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import {
	ackFrame,
	awarenessFrame,
	errorFrame,
	FRAME_ACK,
	FRAME_AWARENESS,
	FRAME_ERROR,
	FRAME_SYNC,
	isEmptyUpdate,
	step1Frame,
	updateFrame,
} from "./wire.ts";

describe("the collaboration frames", () => {
	it("sends the server's state vector as sync step 1", () => {
		const doc = new Y.Doc();
		doc.get("t").insert(0, "hello");
		const decoder = decoding.createDecoder(step1Frame(doc));
		expect(decoding.readVarUint(decoder)).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(decoder)).toBe(0);
		expect(decoding.readVarUint8Array(decoder)).toEqual(
			Y.encodeStateVector(doc),
		);
	});

	it("wraps an update as a sync update message", () => {
		const doc = new Y.Doc();
		doc.get("t").insert(0, "x");
		const update = Y.encodeStateAsUpdate(doc);
		const decoder = decoding.createDecoder(updateFrame(update));
		expect(decoding.readVarUint(decoder)).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(decoder)).toBe(2);
		expect(decoding.readVarUint8Array(decoder)).toEqual(update);
	});

	it("wraps an awareness update", () => {
		const update = Uint8Array.of(1, 2, 3);
		const decoder = decoding.createDecoder(awarenessFrame(update));
		expect(decoding.readVarUint(decoder)).toBe(FRAME_AWARENESS);
		expect(decoding.readVarUint8Array(decoder)).toEqual(update);
	});

	it("carries the code of a refused message", () => {
		const decoder = decoding.createDecoder(errorFrame("read-only"));
		expect(decoding.readVarUint(decoder)).toBe(FRAME_ERROR);
		expect(decoding.readVarString(decoder)).toBe("read-only");
	});

	it("recognises the update that changes nothing", () => {
		const doc = new Y.Doc();
		expect(isEmptyUpdate(Y.encodeStateAsUpdate(doc))).toBe(true);
		doc.get("t").insert(0, "x");
		expect(isEmptyUpdate(Y.encodeStateAsUpdate(doc))).toBe(false);
	});

	it("carries the id of a committed update", () => {
		const decoder = decoding.createDecoder(ackFrame(4711));
		expect(decoding.readVarUint(decoder)).toBe(FRAME_ACK);
		expect(decoding.readVarUint(decoder)).toBe(4711);
	});
});
