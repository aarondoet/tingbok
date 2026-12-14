import { createServer as createNetServer, type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type FakePrinter,
	startFakePrinter,
} from "../../../../tests/helpers/fake-printer.ts";
import { encodeRequest, OPERATION } from "./ipp.ts";
import { beforeSend, httpUri, IppSendError, sendIpp } from "./transport.ts";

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

describe("sendIpp", () => {
	let printer: FakePrinter;

	beforeEach(async () => {
		printer = await startFakePrinter();
	});
	afterEach(async () => {
		await printer.stop();
	});

	const uri = () => printer.uri;

	it("returns the printer's reply", async () => {
		const reply = await sendIpp(uri(), request);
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
		const error = await sendIpp(closed, request).catch(
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(IppSendError);
		expect((error as IppSendError).beforeSend).toBe(true);
		expect((error as IppSendError).message).toBe(
			"The printer cannot be reached",
		);
	});

	it("reports a connection that ends without a reply as a failure after sending", async () => {
		printer.setMode("drop");
		const error = await sendIpp(uri(), request).catch(
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(IppSendError);
		expect((error as IppSendError).beforeSend).toBe(false);
		expect((error as IppSendError).message).toBe(
			"The connection to the printer was lost",
		);
	});

	it("returns the reply of an offline printer as bytes, the status of an HTTP error being the caller's to read", async () => {
		printer.setMode("offline");
		const reply = await sendIpp(uri(), request);
		expect(reply.byteLength).toBe(0);
	});

	it("reports a reply that is cut short as a failure after sending", async () => {
		const fetch = async () =>
			({
				arrayBuffer: async () => {
					throw new Error("aborted");
				},
			}) as unknown as Response;
		const error = await sendIpp("ipp://printer.example/ipp", request, {
			fetch,
		}).catch((caught: unknown) => caught);
		expect((error as IppSendError).beforeSend).toBe(false);
		expect((error as IppSendError).message).toBe(
			"The printer's reply was cut short",
		);
	});

	it("treats a request that outlives its timeout as sent, never as safe to repeat", async () => {
		const fetch = (_url: string, init: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener("abort", () =>
					reject(init.signal?.reason),
				);
			});
		const error = await sendIpp("ipp://printer.example/ipp", request, {
			fetch,
			timeoutMs: 5,
		}).catch((caught: unknown) => caught);
		expect((error as IppSendError).beforeSend).toBe(false);
	});
});
