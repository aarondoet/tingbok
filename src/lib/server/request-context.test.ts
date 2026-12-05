import { describe, expect, it } from "vitest";
import { currentRequestId, runInRequest } from "./request-context.ts";

describe("the request context", () => {
	it("is empty outside a request", () => {
		expect(currentRequestId()).toBeUndefined();
	});

	it("is the request's own inside it, including after awaits, and not shared between requests", async () => {
		const seen: (string | undefined)[] = [];
		await Promise.all([
			runInRequest({ requestId: "a" }, async () => {
				await new Promise((done) => setTimeout(done, 5));
				seen.push(currentRequestId());
			}),
			runInRequest({ requestId: "b" }, async () => {
				seen.push(currentRequestId());
			}),
		]);
		expect(seen.sort()).toEqual(["a", "b"]);
		expect(currentRequestId()).toBeUndefined();
	});
});
