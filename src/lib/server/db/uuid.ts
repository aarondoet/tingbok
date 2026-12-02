/**
 * UUIDv7 (RFC 9562): a 48-bit Unix timestamp in milliseconds, the version 7, the variant `10` and
 * 74 random bits. Sorted by text, they sort by creation time (to the millisecond; IDs created in
 * the same millisecond sort randomly among themselves).
 *
 * Primary keys get their UUIDv7 from PostgreSQL (`id()` in `columns.ts`). This generator is for
 * IDs that are needed before the insert. The clock and the randomness are injectable, so tests and
 * seeds produce reproducible IDs.
 */
import { Temporal } from "#lib/time/temporal.ts";

export type FillRandom = (bytes: Uint8Array<ArrayBuffer>) => void;

const cryptoRandom: FillRandom = (bytes) => {
	crypto.getRandomValues(bytes);
};

export function uuidv7(
	now: () => Temporal.Instant = () => Temporal.Now.instant(),
	fillRandom: FillRandom = cryptoRandom,
): string {
	const bytes = new Uint8Array(16);
	fillRandom(bytes);
	let ms = BigInt(now().epochMilliseconds);
	for (let i = 5; i >= 0; i--) {
		bytes[i] = Number(ms & 0xffn);
		ms >>= 8n;
	}
	bytes[6] = 0x70 | (bytes[6]! & 0x0f);
	bytes[8] = 0x80 | (bytes[8]! & 0x3f);
	const hex = Array.from(bytes, (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The creation time encoded in a UUIDv7. */
export function uuidv7Instant(id: string): Temporal.Instant {
	const ms = Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
	return Temporal.Instant.fromEpochMilliseconds(ms);
}
