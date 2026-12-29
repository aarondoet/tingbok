import { beforeEach, expect, it, vi } from "vitest";
import { PIECE_BYTES } from "./types.ts";
import { UploadEnded, uploadParts } from "./upload.ts";

const sent: { path: string; size: number }[] = [];
const waits: number[] = [];
/** The answers to the next pieces: a status, or `undefined` when nothing answers. */
let answers: (number | undefined)[] = [];
let finishes: boolean[] = [];
const finishPart = vi.fn<(input: object) => Promise<{ finished: boolean }>>(
	async () => ({
		finished: finishes.shift() ?? true,
	}),
);
const connection = {
	finishPart: finishPart as never,
	wait: async (seconds: number) => void waits.push(seconds),
	fetch: async (path: string, { body }: RequestInit) => {
		const status = answers.length === 0 ? 204 : answers.shift();
		if (status === undefined) throw new TypeError("offline");
		sent.push({ path, size: (body as Uint8Array).length });
		return new Response(null, { status });
	},
};
const splitter = {
	part: async (number: number) => ({
		bytes: new Uint8Array(PIECE_BYTES * number + 5),
		type: "audio/ogg" as const,
	}),
};
const reports: number[] = [];
const upload = (missing: number[]) =>
	uploadParts(
		{ protocolId: "p", recordingId: "r", missing, splitter },
		connection,
		(done) => reports.push(done),
	);

beforeEach(() => {
	for (const list of [sent, waits, reports]) list.length = 0;
	answers = [];
	finishes = [];
	finishPart.mockClear();
});

it("sends the missing parts in pieces", async () => {
	await upload([0, 2]);
	expect(
		sent.map(({ path, size }) => [path.split("/recordings/")[1], size]),
	).toEqual([
		["r/parts/0/pieces/0", 5],
		["r/parts/2/pieces/0", PIECE_BYTES],
		["r/parts/2/pieces/1", PIECE_BYTES],
		["r/parts/2/pieces/2", 5],
	]);
	expect(finishPart.mock.calls.map(([input]) => input)).toEqual([
		{
			...{ protocolId: "p", recordingId: "r", part: 0, pieces: 1 },
			type: "audio/ogg",
		},
		{
			...{ protocolId: "p", recordingId: "r", part: 2, pieces: 3 },
			type: "audio/ogg",
		},
	]);
	expect(reports).toEqual([0, 1, 2]);
});

it("sends a piece again that does not arrive", async () => {
	answers = [undefined, 503, 429, 204];
	await upload([0]);
	expect(waits).toEqual([1, 5, 15]);
	expect(finishPart).toHaveBeenCalledOnce();
	answers = [undefined, undefined, undefined, undefined];
	await expect(upload([0])).rejects.toThrow("cannot be reached");
});

it("ends when the recording is not wanted any more", async () => {
	answers = [404];
	await expect(upload([0])).rejects.toBeInstanceOf(UploadEnded);
	expect(waits).toEqual([]);
});

it("sends a part again when a piece got lost, and gives up in the end", async () => {
	finishes = [false, true];
	await upload([0]);
	expect(sent).toHaveLength(2);
	finishes = [false, false, false];
	await expect(upload([0])).rejects.toBeInstanceOf(UploadEnded);
});
