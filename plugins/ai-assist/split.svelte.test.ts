import {
	ALL_FORMATS,
	BlobSource,
	EncodedPacketSink,
	Input,
	type InputAudioTrack,
} from "mediabunny";
import { describe, expect, it } from "vitest";
import { toneWav } from "../../tests/helpers/tone.ts";
import { compresses, openRecording } from "./split.ts";
import { PART_SECONDS, PIECE_BYTES, PIECES_MAX } from "./types.ts";

const recording = (seconds: number, rate?: number) =>
	new Blob([toneWav(seconds, rate)], { type: "audio/wav" });

async function read(part: { bytes: Uint8Array<ArrayBuffer> }) {
	const input = new Input({
		formats: ALL_FORMATS,
		source: new BlobSource(new Blob([part.bytes])),
	});
	const track = (await input.getPrimaryAudioTrack()) as InputAudioTrack;
	const first = await new EncodedPacketSink(track).getFirstPacket();
	return {
		format: await input.getMimeType(),
		seconds: await input.computeDuration(),
		channels: await track.getNumberOfChannels(),
		codec: await track.getCodec(),
		start: first!.timestamp,
	};
}

describe("a recording", () => {
	it("is cut into parts of ten minutes, compressed for speech", async () => {
		expect(await compresses()).toBe(true);
		const seconds = PART_SECONDS + 2;
		const opened = (await openRecording(recording(seconds)))!;
		expect(opened.seconds).toBe(seconds);
		const first = await opened.part(0);
		expect(first.type).toBe("audio/ogg");
		expect(await read(first)).toMatchObject({
			...{ codec: "opus", channels: 1 },
			format: expect.stringContaining("audio/ogg"),
			seconds: expect.closeTo(PART_SECONDS, 0),
		});
		// Ten minutes are far below what a service takes.
		expect(first.bytes.length).toBeLessThan(3_000_000);
		const last = await read(await opened.part(1));
		expect(last.seconds).toBeCloseTo(2, 0);
		expect(last.start).toBeCloseTo(0, 0);
		opened.close();
	}, 60_000);

	it("stays small enough where the browser cannot compress", async () => {
		const opened = (await openRecording(recording(PART_SECONDS, 16_000), () =>
			Promise.resolve(false),
		))!;
		const part = await opened.part(0);
		expect(part.type).toBe("audio/wav");
		expect(await read(part)).toMatchObject({
			...{ codec: "pcm-s16", channels: 1, seconds: PART_SECONDS },
		});
		expect(part.bytes.length).toBeLessThan(25_000_000);
		expect(part.bytes.length).toBeLessThan(PIECE_BYTES * PIECES_MAX);
		opened.close();
	}, 60_000);

	it("has at least one second", async () => {
		const opened = (await openRecording(recording(0.4)))!;
		expect(opened.seconds).toBe(1);
		expect((await read(await opened.part(0))).seconds).toBeCloseTo(0.4, 1);
		opened.close();
	});

	it("is refused when nobody could hear anything in it", async () => {
		expect(await openRecording(new Blob(["Not a recording"]))).toBeUndefined();
	});
});
