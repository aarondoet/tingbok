/** A recording for tests: a WAV file with one channel that holds a tone. */
export function toneWav(seconds: number, rate = 8000): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(44 + seconds * rate * 2);
	const view = new DataView(bytes.buffer);
	const name = (at: number, text: string) =>
		bytes.set(new TextEncoder().encode(text), at);
	name(0, "RIFF");
	view.setUint32(4, bytes.length - 8, true);
	name(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	name(36, "data");
	view.setUint32(40, seconds * rate * 2, true);
	for (let index = 0; index < seconds * rate; index += 1) {
		view.setInt16(
			44 + index * 2,
			Math.round(8000 * Math.sin((index * 2 * Math.PI * 440) / rate)),
			true,
		);
	}
	return bytes;
}
