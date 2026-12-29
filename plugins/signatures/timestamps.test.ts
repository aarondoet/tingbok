import { Temporal } from "@tingbok/plugin-sdk/time";
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { startTimestampServer } from "../../tests/helpers/timestamp-server.ts";
import {
	makeTimestampService,
	verifyTimestamp,
} from "./tests/helpers/authority.ts";
import { createTimestamps, TimestampServiceError } from "./timestamps.ts";

const made = makeTimestampService();
const server = await startTimestampServer(made.answer);
afterAll(() => server.close());

const DATA = new Uint8Array([1, 2, 3]);
const digestOf = (data: Uint8Array) =>
	new Uint8Array(createHash("sha256").update(data).digest());
const http = { fetch: (url: string | URL, init?: object) => fetch(url, init) };
const now = () => Temporal.Now.instant();

describe("the timestamps", () => {
	it("are about the checksum and come from the service the operator named", async () => {
		const service = createTimestamps(http, {
			url: server.url,
			authorization: "Basic abc",
			now,
		});
		const token = await service.timestamp(digestOf(DATA), "SHA-256");
		expect(verifyTimestamp(token, DATA, made)).toBe(true);
		await createTimestamps(http, { url: server.url, now }).timestamp(
			digestOf(DATA),
			"SHA-256",
		);
		expect(server.asked).toEqual([
			{ authorization: "Basic abc" },
			{ authorization: undefined },
		]);
	});

	it("are refused when they are about something else, or from another time", async () => {
		const other = createTimestamps(
			{
				fetch: async () =>
					new Response(made.answer(made.query(new Uint8Array([9])))),
			},
			{ url: server.url, now },
		);
		await expect(other.timestamp(digestOf(DATA), "SHA-256")).rejects.toThrow(
			TimestampServiceError,
		);
		const late = createTimestamps(http, {
			url: server.url,
			now: () => now().add({ minutes: 2 }),
		});
		await expect(late.timestamp(digestOf(DATA), "SHA-256")).rejects.toThrow(
			/clocks .* apart/,
		);
	});

	it("are missing when the service fails", async () => {
		server.onRequest(async () => {
			throw new Error("down");
		});
		await expect(
			createTimestamps(http, { url: server.url, now }).timestamp(
				digestOf(DATA),
				"SHA-256",
			),
		).rejects.toThrow("The service gave no timestamp");
	});
});
