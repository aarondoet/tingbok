import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import * as server from "#lib/server/collab/wire.ts";
import {
	awarenessFrame,
	isEmptyUpdate,
	step2Frame,
	FRAME_ACK,
	FRAME_AWARENESS,
	FRAME_ERROR,
	FRAME_SYNC,
	readFrame,
	step1Frame,
	syncFrame,
	updateFrame,
} from "./frames.ts";

describe("the client's frames", () => {
	it("are the server's frame types", () => {
		expect(FRAME_SYNC).toBe(server.FRAME_SYNC);
		expect(FRAME_AWARENESS).toBe(server.FRAME_AWARENESS);
		expect(FRAME_ERROR).toBe(server.FRAME_ERROR);
		expect(FRAME_ACK).toBe(server.FRAME_ACK);
	});

	it("encode the same bytes as the server's builders", () => {
		const doc = new Y.Doc();
		doc.get("source").insert(0, "hello");
		expect(step1Frame(doc)).toEqual(server.step1Frame(doc));
		const update = Y.encodeStateAsUpdate(doc);
		expect(updateFrame(update)).toEqual(server.updateFrame(update));
		expect(awarenessFrame(update)).toEqual(server.awarenessFrame(update));
	});

	it("wrap a sync sub-message after the sync frame type", () => {
		const frame = syncFrame((encoder) => encoding.writeVarUint(encoder, 7));
		const decoder = decoding.createDecoder(frame);
		expect(decoding.readVarUint(decoder)).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(decoder)).toBe(7);
	});

	it("read the frame type and leave the decoder after it", () => {
		const { type, decoder } = readFrame(awarenessFrame(new Uint8Array([1, 2])));
		expect(type).toBe(FRAME_AWARENESS);
		expect(decoding.readVarUint8Array(decoder)).toEqual(new Uint8Array([1, 2]));
	});

	it("recognises an empty update exactly as the server does", () => {
		const doc = new Y.Doc();
		expect(isEmptyUpdate(Y.encodeStateAsUpdate(doc))).toBe(true);
		expect(isEmptyUpdate(Y.encodeStateAsUpdate(doc))).toBe(
			server.isEmptyUpdate(Y.encodeStateAsUpdate(doc)),
		);
		doc.get("source").insert(0, "a");
		const update = Y.encodeStateAsUpdate(doc);
		expect(isEmptyUpdate(update)).toBe(false);
		expect(isEmptyUpdate(update)).toBe(server.isEmptyUpdate(update));
		expect(isEmptyUpdate(new Uint8Array([0, 0, 0]))).toBe(false);
	});

	it("wraps an update as a step 2 sync message", () => {
		const doc = new Y.Doc();
		doc.get("source").insert(0, "step");
		const update = Y.encodeStateAsUpdate(doc);
		const { type, decoder } = readFrame(step2Frame(update));
		expect(type).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(decoder)).toBe(1);
		expect(decoding.readVarUint8Array(decoder)).toEqual(update);
	});
});
