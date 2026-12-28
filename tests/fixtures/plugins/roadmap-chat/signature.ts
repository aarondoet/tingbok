import { createHmac, timingSafeEqual } from "node:crypto";

/** How old a signed request may be, in seconds, so that nobody can send a recorded one again later. */
const MAX_AGE = 300;

/** Whether a request carries Slack's signature (`v0`) of its raw bytes, made with the shared secret. */
export function isSigned(
	{ bytes, headers }: { bytes: Uint8Array; headers: Pick<Headers, "get"> },
	secret: string,
	now: number,
): boolean {
	const time = headers.get("x-slack-request-timestamp") ?? "";
	if (!(Math.abs(now - Number(time)) <= MAX_AGE) || time === "") return false;
	const expected = createHmac("sha256", secret)
		.update(`v0:${time}:`)
		.update(bytes)
		.digest();
	const given = Buffer.from(
		(headers.get("x-slack-signature") ?? "").replace(/^v0=/, ""),
		"hex",
	);
	return given.length === expected.length && timingSafeEqual(given, expected);
}
