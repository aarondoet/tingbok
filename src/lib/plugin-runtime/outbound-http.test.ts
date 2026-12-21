import {
	NO_OUTBOUND_POLICY,
	parseOutboundPolicy,
} from "#lib/server/http/outbound-policy.ts";
import { describe, expect, it, vi } from "vitest";
import { OutboundTargetError } from "#lib/server/http/outbound-target.ts";
import { pluginOutboundHttp, type PinnedSend } from "./outbound-http.ts";

const publicAddress = async () => [{ address: "93.184.216.34", family: 4 }];

function sender(response = new Response("ok", { status: 207 })) {
	return vi.fn<PinnedSend>(async () => response);
}

describe("a plugin's outgoing request", () => {
	it("sends an https request to the checked address with its method, headers and body", async () => {
		const send = sender();
		const http = pluginOutboundHttp({
			policy: NO_OUTBOUND_POLICY,
			resolve: publicAddress,
			send,
		});
		const response = await http.fetch("https://dav.example.org/cal/", {
			method: "PROPFIND",
			headers: { Depth: "1", "Content-Type": "text/xml" },
			body: "<x/>",
			timeoutMs: 500,
		});
		expect(response.status).toBe(207);
		const [target, request, options] = send.mock.calls[0]!;
		expect(target).toMatchObject({
			address: "93.184.216.34",
			family: 4,
			url: new URL("https://dav.example.org/cal/"),
		});
		expect(request).toEqual({
			method: "PROPFIND",
			headers: { depth: "1", "content-type": "text/xml" },
			body: "<x/>",
		});
		expect(options).toEqual({ timeoutMs: 500 });
	});

	it("defaults to GET with no body and the standard timeout", async () => {
		const send = sender();
		const http = pluginOutboundHttp({
			policy: NO_OUTBOUND_POLICY,
			resolve: publicAddress,
			send,
		});
		await http.fetch(new URL("https://dav.example.org/"));
		const [, request, options] = send.mock.calls[0]!;
		expect(request).toEqual({ method: "GET", headers: {} });
		expect(options).toEqual({ timeoutMs: 10_000 });
	});

	it("passes a byte or buffer body through as bytes", async () => {
		const send = sender();
		const http = pluginOutboundHttp({
			policy: NO_OUTBOUND_POLICY,
			resolve: publicAddress,
			send,
		});
		await http.fetch("https://dav.example.org/", {
			method: "PUT",
			body: new Uint8Array([1, 2]),
		});
		await http.fetch("https://dav.example.org/", {
			method: "PUT",
			body: new Uint8Array([3]).buffer,
		});
		expect(send.mock.calls[0]![1].body).toEqual(new Uint8Array([1, 2]));
		expect(send.mock.calls[1]![1].body).toEqual(new Uint8Array([3]));
	});

	it("refuses a body that is neither text nor bytes", async () => {
		const http = pluginOutboundHttp({
			policy: NO_OUTBOUND_POLICY,
			resolve: publicAddress,
			send: sender(),
		});
		await expect(
			http.fetch("https://dav.example.org/", {
				method: "PUT",
				body: new Blob(["x"]),
			}),
		).rejects.toThrow(TypeError);
	});

	it("refuses plain http and URLs with credentials before it sends anything", async () => {
		const send = sender();
		const http = pluginOutboundHttp({
			policy: NO_OUTBOUND_POLICY,
			resolve: publicAddress,
			send,
		});
		await expect(http.fetch("http://dav.example.org/")).rejects.toMatchObject({
			problem: "not-https",
		});
		await expect(
			http.fetch("https://user:pw@dav.example.org/"),
		).rejects.toMatchObject({ problem: "credentials" });
		expect(send).not.toHaveBeenCalled();
	});

	it("refuses a private address unless the instance allows it", async () => {
		const send = sender();
		const private10 = async () => [{ address: "10.0.0.5", family: 4 }];
		await expect(
			pluginOutboundHttp({
				policy: NO_OUTBOUND_POLICY,
				resolve: private10,
				send,
			}).fetch("https://radicale.lan/"),
		).rejects.toBeInstanceOf(OutboundTargetError);
		await pluginOutboundHttp({
			policy: parseOutboundPolicy("1"),
			resolve: private10,
			send,
		}).fetch("https://radicale.lan/");
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0]![0].address).toBe("10.0.0.5");
	});

	it("uses the system resolver when none is injected", async () => {
		const send = sender();
		await expect(
			pluginOutboundHttp({ policy: NO_OUTBOUND_POLICY, send }).fetch(
				"https://127.0.0.1/",
			),
		).rejects.toMatchObject({ problem: "private-address" });
		expect(send).not.toHaveBeenCalled();
	});

	it("sends with the production sender when none is injected", async () => {
		await expect(
			pluginOutboundHttp({ policy: NO_OUTBOUND_POLICY }).fetch(
				"https://localhost/",
				{
					timeoutMs: 50,
				},
			),
		).rejects.toMatchObject({ problem: "private-address" });
	});

	it("sends by default through the pinned request, which fails fast on an unanswered address", async () => {
		const http = pluginOutboundHttp({
			policy: parseOutboundPolicy("1"),
			resolve: async () => [{ address: "127.0.0.1", family: 4 }],
		});
		await expect(
			http.fetch("https://dav.example.org:9/", { timeoutMs: 1 }),
		).rejects.toThrow();
	});
});
