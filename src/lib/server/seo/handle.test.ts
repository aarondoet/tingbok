import { describe, expect, it } from "vitest";
import { handleSeo } from "./handle.ts";

const run = (response: Response) =>
	handleSeo({ event: {} as never, resolve: async () => response });

describe("handleSeo", () => {
	it("makes every response noindex by default", async () => {
		const response = await run(new Response("x"));
		expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
	});

	it("leaves the header a public route set", async () => {
		const response = await run(
			new Response("x", { headers: { "x-robots-tag": "index, follow" } }),
		);
		expect(response.headers.get("x-robots-tag")).toBe("index, follow");
	});
});
