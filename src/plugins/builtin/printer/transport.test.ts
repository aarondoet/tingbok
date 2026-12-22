import { createServer as createNetServer, type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type FakePrinter,
	startFakePrinter,
} from "@tingbok/plugin-sdk/testing";
import { encodeRequest, OPERATION } from "./ipp.ts";
import {
	beforeSend,
	httpUri,
	IppSendError,
	type IppHttp,
	sendIpp,
} from "./transport.ts";

const request = encodeRequest(OPERATION.getPrinterAttributes, 1, []);

describe("httpUri", () => {
	it("maps ipp to http and ipps to https, with the IPP port by default", () => {
		expect(httpUri("ipp://printer.example/ipp/print")).toBe(
			"http://printer.example:631/ipp/print",
		);
		expect(httpUri("ipps://printer.example:8631/ipp")).toBe(
			"https://printer.example:8631/ipp",
		);
	});

	it("refuses a URI that is not IPP", () => {
		expect(() => httpUri("http://printer.example/ipp")).toThrow(IppSendError);
		expect(() => httpUri("not a uri")).toThrow();
	});
});

describe("beforeSend", () => {
	it("is true for a refused, unknown or unresolvable host, and for a TLS failure", () => {
		expect(beforeSend({ cause: { code: "ECONNREFUSED" } })).toBe(true);
		expect(beforeSend({ cause: { code: "ENOTFOUND" } })).toBe(true);
		expect(beforeSend({ code: "EAI_AGAIN" })).toBe(true);
		expect(
			beforeSend({ cause: { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" } }),
		).toBe(true);
		expect(
			beforeSend({ cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" } }),
		).toBe(true);
	});

	it("is false for a reset connection, a timeout after sending, or an error that has no code", () => {
		expect(beforeSend({ cause: { code: "ECONNRESET" } })).toBe(false);
		expect(beforeSend({ cause: { code: "UND_ERR_SOCKET" } })).toBe(false);
		expect(beforeSend(new Error("boom"))).toBe(false);
		expect(beforeSend("a string")).toBe(false);
		expect(beforeSend(undefined)).toBe(false);
	});
});

/** The plugin's client without an allow-list, so the tests reach the fake printer on 127.0.0.1. */
const direct: IppHttp = {
	fetch: (url, init) =>
		globalThis.fetch(url, {
			method: init.method,
			headers: init.headers,
			body: init.body as BodyInit,
			signal: AbortSignal.timeout(init.timeoutMs),
		}),
};

describe("sendIpp", () => {
	let printer: FakePrinter;

	beforeEach(async () => {
		printer = await startFakePrinter();
	});
	afterEach(async () => {
		await printer.stop();
	});

	const uri = () => printer.uri;
	const send = (
		target: string,
		options: { http?: IppHttp; timeoutMs?: number } = {},
	) => sendIpp(target, request, { http: direct, ...options });

	it("returns the printer's reply", async () => {
		const reply = await send(uri());
		expect(reply.byteLength).toBeGreaterThan(8);
		expect(reply[1]).toBe(1);
	});

	it("reports a printer that cannot be reached as a failure before sending", async () => {
		const port = await new Promise<number>((resolve) => {
			const probe = createNetServer().listen(0, "127.0.0.1", () => {
				const { port: free } = probe.address() as AddressInfo;
				probe.close(() => resolve(free));
			});
		});
		const closed = `ipp://127.0.0.1:${port}/ipp/print`;
		const error = await send(closed).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(IppSendError);
		expect((error as IppSendError).beforeSend).toBe(true);
		expect((error as IppSendError).message).toBe(
			"The printer cannot be reached",
		);
	});

	it("reports an address that the allow-list refuses as a failure before sending", async () => {
		const refused = Object.assign(new Error("refused"), {
			name: "OutboundTargetError",
		});
		const http: IppHttp = {
			fetch: async () => {
				throw refused;
			},
		};
		const error = await send(uri(), { http }).catch(
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(IppSendError);
		expect((error as IppSendError).beforeSend).toBe(true);
		expect((error as IppSendError).message).toBe(
			"The printer's address is not allowed",
		);
		expect((error as IppSendError).cause).toBe(refused);
	});

	it("reports a connection that ends without a reply as a failure after sending", async () => {
		printer.setMode("drop");
		const error = await send(uri()).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(IppSendError);
		expect((error as IppSendError).beforeSend).toBe(false);
		expect((error as IppSendError).message).toBe(
			"The connection to the printer was lost",
		);
	});

	it("returns the reply of an offline printer as bytes, the status of an HTTP error being the caller's to read", async () => {
		printer.setMode("offline");
		const reply = await send(uri());
		expect(reply.byteLength).toBe(0);
	});

	it("reports a reply that is cut short as a failure after sending", async () => {
		const http: IppHttp = {
			fetch: async () =>
				({
					arrayBuffer: async () => {
						throw new Error("aborted");
					},
				}) as unknown as Response,
		};
		const error = await sendIpp("ipp://printer.example/ipp", request, {
			http,
		}).catch((caught: unknown) => caught);
		expect((error as IppSendError).beforeSend).toBe(false);
		expect((error as IppSendError).message).toBe(
			"The printer's reply was cut short",
		);
	});

	it("treats a request that outlives its timeout as sent, never as safe to repeat", async () => {
		const http: IppHttp = {
			fetch: (_url, init) =>
				new Promise<Response>((_resolve, reject) => {
					setTimeout(() => reject(new Error("timed out")), init.timeoutMs);
				}),
		};
		const error = await send("ipp://printer.example/ipp", {
			http,
			timeoutMs: 5,
		}).catch((caught: unknown) => caught);
		expect((error as IppSendError).beforeSend).toBe(false);
	});
});
