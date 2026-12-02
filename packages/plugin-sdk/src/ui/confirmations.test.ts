import { describe, expect, it } from "vitest";
import { pending, requestConfirmation } from "./confirmations.svelte.ts";

describe("requestConfirmation", () => {
	it("counts only the first answer", async () => {
		const answer = requestConfirmation((() => {}) as never, 7);
		const [entry] = pending;
		expect(entry!.args.data).toBe(7);
		expect(entry!.args.submitter).toBeNull();
		entry!.args.confirm();
		entry!.args.abort();
		await expect(answer).resolves.toBe(true);
		expect(pending).toHaveLength(0);
	});
});
