import { readFileSync } from "node:fs";
import { createServer as createPlainServer } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	MAX_RESPONSE_BYTES,
	postPinned,
	SNIPPET_LENGTH,
} from "./pinned-post.ts";

const fixtures = fileURLToPath(
	new URL("../../../../tests/fixtures/webhooks/", import.meta.url),
);
const cert = readFileSync(`${fixtures}receiver-cert.pem`);
const key = readFileSync(`${fixtures}receiver-key.pem`);
const ca = cert;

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
			if (req.url === "/redirect") {
				res.writeHead(302, { location: "/elsewhere" });
				res.end("moved");
				return;
			}
			if (req.url === "/big") {
				res.writeHead(500);
				res.end("x".repeat(MAX_RESPONSE_BYTES * 3));
				return;
			}
			if (req.url === "/exact") {
				// The cap is reached in one read, and the next read is past it.
				res.writeHead(200);
				res.write("x".repeat(MAX_RESPONSE_BYTES));
				setTimeout(() => res.end("extra"), 50);
				return;
			}
			if (req.url === "/cut") {
				// The receiver hangs up halfway through its answer.
				res.writeHead(200, { "content-length": "100" });
				res.write("partial");
				setTimeout(() => res.socket?.destroy(), 50);
				return;
			}
			if (req.url === "/slow") return;
			res.writeHead(204);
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

describe("the pinned webhook request", () => {
	it("posts the body with its headers and returns the status", async () => {
		const response = await postPinned(target("/in"), {
			headers: { "content-type": "application/json", "x-test": "1" },
			body: '{"a":1}',
			ca,
		});
		expect(response).toEqual({ status: 204, snippet: "" });
		const last = seen.at(-1)!;
		expect(last.method).toBe("POST");
		expect(last.url).toBe("/in");
		expect(last.body).toBe('{"a":1}');
		expect(last.headers).toMatchObject({
			"content-type": "application/json",
			"x-test": "1",
			"content-length": "7",
		});
	});

	it("connects to the approved address, whatever the host name resolves to", async () => {
		// 127.0.0.2 has no listener: a request that followed DNS for `localhost` would still work,
		// so this proves the approved address is what is used.
		await expect(
			postPinned(target("/in", "localhost", "127.0.0.2"), {
				headers: {},
				body: "",
				timeoutMs: 2000,
				ca,
			}),
		).rejects.toThrow();
	});

	it("returns a redirect as the answer and does not follow it", async () => {
		const response = await postPinned(target("/redirect"), {
			headers: {},
			body: "",
			ca,
		});
		expect(response.status).toBe(302);
		expect(seen.some((request) => request.url === "/elsewhere")).toBe(false);
	});

	it("reads no further than the cap when the answer ends past it in a later read", async () => {
		const response = await postPinned(target("/exact"), {
			headers: {},
			body: "",
			ca,
		});
		expect(response.status).toBe(200);
		expect(response.snippet).toBe("x".repeat(SNIPPET_LENGTH));
	});

	it("resolves with what arrived when the receiver hangs up mid-answer", async () => {
		const response = await postPinned(target("/cut"), {
			headers: {},
			body: "",
			ca,
		});
		expect(response).toEqual({ status: 200, snippet: "partial" });
	});

	it("connects to port 443 when the URL names no port", async () => {
		// Nothing listens on 443 here: the request must fail at the connection or the certificate.
		await expect(
			postPinned(
				{
					url: new URL("https://localhost/in"),
					address: "127.0.0.1",
					family: 4,
				},
				{ headers: {}, body: "", timeoutMs: 2000, ca },
			),
		).rejects.toThrow();
	});

	it("keeps only the start of a long answer", async () => {
		const response = await postPinned(target("/big"), {
			headers: {},
			body: "",
			ca,
		});
		expect(response.status).toBe(500);
		expect(response.snippet.length).toBeLessThanOrEqual(SNIPPET_LENGTH);
		expect(response.snippet.startsWith("xxx")).toBe(true);
	});

	it("gives up when the receiver does not answer in time", async () => {
		await expect(
			postPinned(target("/slow"), {
				headers: {},
				body: "",
				timeoutMs: 200,
				ca,
			}),
		).rejects.toThrow(/did not answer/);
	});

	it("refuses a certificate the trusted authority does not sign", async () => {
		await expect(
			postPinned(target("/in"), { headers: {}, body: "" }),
		).rejects.toThrow();
	});

	it("posts over plain HTTP to the approved address when the target is http://", async () => {
		const plain = createPlainServer((req, res) => {
			let body = "";
			req.on("data", (chunk: Buffer) => {
				body += chunk.toString("utf8");
			});
			req.on("end", () => {
				res.writeHead(202);
				res.end(`got ${req.method} ${body}`);
			});
		});
		await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
		try {
			const plainPort = (plain.address() as AddressInfo).port;
			const answer = await postPinned(
				{
					url: new URL(`http://hooks.example.org:${plainPort}/in`),
					address: "127.0.0.1",
					family: 4,
				},
				{ headers: {}, body: "payload" },
			);
			expect(answer.status).toBe(202);
			expect(answer.snippet).toBe("got POST payload");
		} finally {
			await new Promise((resolve) => plain.close(resolve));
		}
	});
});
