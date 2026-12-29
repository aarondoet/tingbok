/*
 * Timestamps (RFC 3161) from the service that the operator named. It gets the checksum of a signature, never the file
 * or a name. What it answers is checked before it goes into a PDF.
 */
import { HttpTimestampAuthority, type TimestampAuthority } from "@libpdf/core";
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as pkijs from "pkijs";

const TIMEOUT_MS = 10_000;
/** How far the clock of the service may be from the clock of the instance. */
const TOLERANCE_SECONDS = 60;

/** No timestamp, or none that can be used. */
export class TimestampServiceError extends Error {}

/** What a token is about: the checksum, and the time. */
function readToken(token: Uint8Array): { hash: Uint8Array; at: number } {
	const { content } = pkijs.ContentInfo.fromBER(new Uint8Array(token));
	const signed = new pkijs.SignedData({ schema: content });
	const info = pkijs.TSTInfo.fromBER(
		signed.encapContentInfo.eContent!.getValue(),
	);
	return {
		hash: new Uint8Array(info.messageImprint.hashedMessage.getValue()),
		at: info.genTime.getTime(),
	};
}

export function createTimestamps(
	http: OutboundHttp,
	{
		url,
		authorization,
		now,
	}: { url: string; authorization?: string; now: () => Temporal.Instant },
): TimestampAuthority {
	const service = new HttpTimestampAuthority(url, {
		headers: {
			"user-agent": "Tingbok",
			...(authorization === undefined ? {} : { authorization }),
		},
		timeout: TIMEOUT_MS,
		fetch: ((address: string, init: RequestInit) =>
			http.fetch(address, {
				...init,
				timeoutMs: TIMEOUT_MS,
			})) as typeof globalThis.fetch,
	});
	return {
		async timestamp(digest, algorithm) {
			let token: Uint8Array;
			let read: ReturnType<typeof readToken>;
			try {
				token = await service.timestamp(digest, algorithm);
				read = readToken(token);
			} catch (error) {
				throw new TimestampServiceError("The service gave no timestamp", {
					cause: error,
				});
			}
			if (!Buffer.from(read.hash).equals(digest)) {
				throw new TimestampServiceError(
					"The timestamp is about something else",
				);
			}
			const apart = Math.abs(read.at - now().epochMilliseconds) / 1000;
			if (apart > TOLERANCE_SECONDS) {
				throw new TimestampServiceError(
					`The clocks of the service and the instance are ${Math.round(apart)} seconds apart`,
				);
			}
			return token;
		},
	};
}
