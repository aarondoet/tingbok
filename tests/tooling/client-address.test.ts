import { describe, expect, it } from "vitest";
import { clientAddress } from "../../server/client-address.ts";

const upgrade = (headers: Record<string, string | string[]>) =>
	({ headers, socket: { remoteAddress: "10.0.0.1" } }) as never;

/* The address that a WebSocket upgrade is counted for; requests get theirs from adapter-node, by the same rules. */
describe("the address of a WebSocket's client", () => {
	it("is the connection's while no header is configured, whatever the client claims", () => {
		const claimed = upgrade({ "x-forwarded-for": "1.2.3.4" });
		expect(clientAddress(claimed, {})).toBe("10.0.0.1");
		expect(clientAddress(claimed, { ADDRESS_HEADER: "" })).toBe("10.0.0.1");
	});

	it("is the configured header's, and unknown when the proxy sent none", () => {
		const env = { ADDRESS_HEADER: "X-Real-IP" };
		expect(clientAddress(upgrade({ "x-real-ip": "1.2.3.4" }), env)).toBe(
			"1.2.3.4",
		);
		expect(clientAddress(upgrade({}), env)).toBeUndefined();
	});

	it("is the entry of X-Forwarded-For that the outermost trusted proxy added", () => {
		const chain = upgrade({ "x-forwarded-for": "6.6.6.6, 1.2.3.4 , 10.0.0.9" });
		const at = (XFF_DEPTH?: string) =>
			clientAddress(chain, {
				ADDRESS_HEADER: "X-Forwarded-For",
				...(XFF_DEPTH === undefined ? {} : { XFF_DEPTH }),
			});
		expect(at()).toBe("10.0.0.9");
		expect(at("2")).toBe("1.2.3.4");
		expect(at("9")).toBeUndefined();
		expect(
			clientAddress(upgrade({}), { ADDRESS_HEADER: "X-Forwarded-For" }),
		).toBeUndefined();
	});
});
