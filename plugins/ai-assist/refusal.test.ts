import { expect, it } from "vitest";
import { isFinal, refusalOf, refusedBy, RefusedError } from "./refusal.ts";

it("keeps a code and the pause that a service asked for, never a text", () => {
	const answer = (wait?: string) =>
		refusedBy(
			new Response("Invalid key sk-123", {
				status: 429,
				headers: wait === undefined ? {} : { "retry-after": wait },
			}),
		);
	expect(answer().refusal).toEqual({ problem: "status-429" });
	expect(answer("90").refusal).toEqual({
		problem: "status-429",
		waitSeconds: 90,
	});
	expect(answer("Wed, 06 Jan 2027 10:00:00 GMT").refusal).toEqual({
		problem: "status-429",
	});
	expect(answer().message).not.toContain("sk-123");
});

it("names what the host refuses, and else says that nothing was reached", () => {
	expect(refusalOf(new RefusedError({ problem: "gone" }))).toEqual({
		problem: "gone",
	});
	expect(
		refusalOf(Object.assign(new Error("No"), { problem: "private-address" })),
	).toEqual({ problem: "private-address" });
	expect(refusalOf(new Error("connect ECONNREFUSED"))).toEqual({
		problem: "unreachable",
	});
});

it("knows when trying again cannot help", () => {
	const isLast = (problem: string) => isFinal({ problem });
	expect(["not-allowed", "status-401", "status-413"].every(isLast)).toBe(true);
	expect(["unreachable", "status-429", "status-500"].some(isLast)).toBe(false);
});
