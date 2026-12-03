import { describe, expect, it } from "vitest";
import { auditRequestOf } from "./log.ts";

describe("auditRequestOf", () => {
	it("takes the client's address and browser", () => {
		expect(
			auditRequestOf({
				request: new Request("http://localhost/", {
					headers: { "user-agent": "Firefox" },
				}),
				getClientAddress: () => "192.0.2.7",
			}),
		).toEqual({ ip: "192.0.2.7", userAgent: "Firefox" });
	});

	it("leaves out a missing browser", () => {
		expect(
			auditRequestOf({
				request: new Request("http://localhost/"),
				getClientAddress: () => "::1",
			}),
		).toEqual({ ip: "::1" });
	});
});
