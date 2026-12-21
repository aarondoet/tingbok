import { readFileSync } from "node:fs";
import { createServer as createPlainServer } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	fetchPinned,
	PINNED_FETCH_MAX_BYTES,
	ResponseTooLargeError,
} from "./pinned-fetch.ts";

const fixtures = fileURLToPath(
	new URL("../../../../tests/fixtures/webhooks/", import.meta.url),
);
const cert = readFileSync(`${fixtures}receiver-cert.pem`);
const key = readFileSync(`${fixtures}receiver-key.pem`);

let server: Server;
let port: number;
const seen: { method?: string; url?: string; body: string; headers: object }[] =
	[];

beforeAll(async () => {
	server = createServer({ cert, key }, (req, res) => {
		let body = "";
		req.on("data", (chunk: Buffer) => {
			body += chunk.toString("utf8");
		});
		req.on("end", () => {
			seen.push({
				method: req.method,
				url: req.url,
				body,
				headers: req.headers,
			});
			if (req.url === "/json") {
				res.writeHead(200, {
					"content-type": "application/json",
					"x-multi": ["a", "b"],
				});
				res.end('{"ok":true}');
				return;
			}
			if (req.url === "/redirect") {
				res.writeHead(302, { location: "/elsewhere" });
				res.end("moved");
				return;
			}
			if (req.url === "/empty") {
				res.writeHead(204);
				res.end();
				return;
			}
			if (req.url === "/big") {
				res.writeHead(200);
				res.write("x".repeat(PINNED_FETCH_MAX_BYTES));
				res.end("x");
				return;
			}
			if (req.url === "/slow") return;
			if (req.url === "/cookies") {
				res.writeHead(200, [
					["Set-Cookie", "a=1"],
					["Set-Cookie", "b=2"],
				]);
				res.end("ok");
				return;
			}
			res.writeHead(200);
			res.end("ok");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
	await new Promise((resolve) => server.close(resolve));
});

function target(path: string, host = "localhost", address = "127.0.0.1") {
	return {
		url: new URL(`https://${host}:${port}${path}`),
		address,
		family: 4 as const,
	};
}

describe("the pinned request", () => {
	it("sends the method, headers and body, and returns a response", async () => {
		const response = await fetchPinned(
			target("/json"),
			{
				method: "PUT",
				headers: { "content-type": "text/plain", "x-test": "1" },
				body: "hello",
			},
			{ ca: cert },
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(response.headers.get("x-multi")).toBe("a, b");
		await expect(response.text()).resolves.toBe('{"ok":true}');
		const last = seen.at(-1)!;
		expect(last).toMatchObject({ method: "PUT", url: "/json", body: "hello" });
		expect(last.headers).toMatchObject({
			"content-type": "text/plain",
			"x-test": "1",
			"content-length": "5",
		});
	});

	it("sends a binary body as it is, and a GET without one", async () => {
		await fetchPinned(
			target("/json"),
			{ method: "POST", body: new Uint8Array([104, 105]) },
			{ ca: cert },
		);
		expect(seen.at(-1)?.body).toBe("hi");
		await fetchPinned(target("/json"), {}, { ca: cert });
		expect(seen.at(-1)).toMatchObject({ method: "GET", body: "" });
	});

	it("gives a body-less status a null body", async () => {
		const response = await fetchPinned(target("/empty"), {}, { ca: cert });
		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
	});

	it("returns a redirect as the answer and does not follow it", async () => {
		const response = await fetchPinned(target("/redirect"), {}, { ca: cert });
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/elsewhere");
	});

	it("connects to the approved address, whatever the host name resolves to", async () => {
		await expect(
			fetchPinned(
				target("/json", "localhost", "127.0.0.2"),
				{},
				{ timeoutMs: 2000, ca: cert },
			),
		).rejects.toThrow();
	});

	it("keeps a header the answer repeats, in order", async () => {
		const response = await fetchPinned(target("/cookies"), {}, { ca: cert });
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	it("refuses an answer larger than the limit", async () => {
		await expect(
			fetchPinned(target("/big"), {}, { ca: cert }),
		).rejects.toBeInstanceOf(ResponseTooLargeError);
	});

	it("times out when the server does not answer", async () => {
		await expect(
			fetchPinned(target("/slow"), {}, { timeoutMs: 100, ca: cert }),
		).rejects.toThrow("did not answer in time");
	});

	it("uses the default HTTPS port when the address has none", async () => {
		// Nothing listens on port 443 here, so the connection is refused (no real request leaves the machine).
		await expect(
			fetchPinned(
				{ url: new URL("https://localhost/"), address: "127.0.0.1", family: 4 },
				{},
				{ timeoutMs: 2000, ca: cert },
			),
		).rejects.toThrow();
	});

	it("sends plain HTTP to the approved address when the target is http://", async () => {
		const plain = createPlainServer((req, res) => {
			res.writeHead(200, { "content-type": "text/plain" });
			res.end(`plain ${req.method} ${req.url}`);
		});
		await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
		try {
			const plainPort = (plain.address() as AddressInfo).port;
			const response = await fetchPinned(
				{
					url: new URL(`http://cal.example.org:${plainPort}/dav`),
					address: "127.0.0.1",
					family: 4,
				},
				{},
			);
			expect(response.status).toBe(200);
			await expect(response.text()).resolves.toBe("plain GET /dav");
		} finally {
			await new Promise((resolve) => plain.close(resolve));
		}
	});
});
