import { describe, expect, it } from "vitest";
import { clientAddressOf } from "./client-address.ts";

describe("clientAddressOf", () => {
	it("returns the address the adapter reports", () => {
		expect(clientAddressOf(() => "192.0.2.4")).toBe("192.0.2.4");
	});

	it("returns undefined when the adapter cannot tell the address", () => {
		expect(
			clientAddressOf(() => {
				throw new Error("Address header was specified but is absent");
			}),
		).toBeUndefined();
	});
});
