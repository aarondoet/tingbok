/*
 * Reads a recording in the browser and cuts it into parts of ten minutes, small enough for any service. A part is
 * compressed for speech, with one channel; a browser that cannot do that makes it larger. Only the part at hand is in
 * memory, never the whole recording.
 */
import {
	ALL_FORMATS,
	BlobSource,
	BufferTarget,
	canEncodeAudio,
	Conversion,
	type ConversionAudioOptions,
	Input,
	OggOutputFormat,
	Output,
	WavOutputFormat,
} from "mediabunny";
import { PART_SECONDS, type PartType } from "./types.ts";

export type Splitter = {
	/** The length of the recording in whole seconds, at least one. */
	seconds: number;
	part: (
		number: number,
	) => Promise<{ bytes: Uint8Array<ArrayBuffer>; type: PartType }>;
	close: () => void;
};

const SPEECH = {
	codec: "opus",
	numberOfChannels: 1,
	sampleRate: 48_000,
	bitrate: 24_000,
} as const;
const PLAIN = {
	codec: "pcm-s16",
	numberOfChannels: 1,
	sampleRate: 16_000,
} as const satisfies ConversionAudioOptions;

/** Whether the browser compresses speech. It does so only on a page with https. */
export const compresses = (): Promise<boolean> =>
	canEncodeAudio(SPEECH.codec, SPEECH);

/** Opens a recording, or answers `undefined` when the browser finds nothing in it that it can hear. */
export async function openRecording(
	file: Blob,
	canCompress: () => Promise<boolean> = compresses,
): Promise<Splitter | undefined> {
	const input = new Input({
		formats: ALL_FORMATS,
		source: new BlobSource(file),
	});
	const close = () => input.dispose();
	const track = await input.getPrimaryAudioTrack().catch(() => null);
	if (track === null || !(await track.canDecode())) {
		close();
		return undefined;
	}
	const duration = await input.computeDuration();
	const seconds = Math.max(1, Math.floor(duration));
	const isSmall = await canCompress();
	return {
		seconds,
		close,
		async part(number) {
			const target = new BufferTarget();
			const output = new Output({
				format: isSmall ? new OggOutputFormat() : new WavOutputFormat(),
				target,
			});
			const end = (number + 1) * PART_SECONDS;
			const conversion = await Conversion.init({
				input,
				output,
				// The last part takes the fraction of a second that `seconds` leaves out.
				trim: {
					start: number * PART_SECONDS,
					end: end >= seconds ? duration : end,
				},
				tracks: "primary",
				video: { discard: true },
				copy: false,
				audio: isSmall ? SPEECH : PLAIN,
				tags: {},
				showWarnings: false,
			});
			await conversion.execute();
			return {
				bytes: new Uint8Array(target.buffer!),
				type: isSmall ? "audio/ogg" : "audio/wav",
			};
		},
	};
}
