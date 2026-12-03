import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serverFetch } from "./fetch.ts";

let server: Server;
let base: string;
const seen: IncomingMessage[] = [];

beforeAll(async () => {
	server = createServer((req, res) => {
		seen.push(req);
		if (req.url === "/moved") {
			res.writeHead(302, { location: "/target" }).end();
		} else if (req.url === "/slow") {
			setTimeout(() => res.end("late"), 500);
		} else {
			res.end(JSON.stringify({ path: req.url }));
		}
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
});

describe("serverFetch", () => {
	it("makes the request and identifies itself", async () => {
		const response = await serverFetch(`${base}/hello`, {
			headers: { accept: "application/json" },
		});
		expect(await response.json()).toEqual({ path: "/hello" });
		expect(seen.at(-1)!.headers).toMatchObject({
			"user-agent": "Tingbok",
			accept: "application/json",
		});
	});

	it("keeps a user agent the caller chose", async () => {
		await serverFetch(`${base}/agent`, { headers: { "user-agent": "Other" } });
		expect(seen.at(-1)!.headers["user-agent"]).toBe("Other");
	});

	it("does not follow redirects", async () => {
		const response = await serverFetch(`${base}/moved`);
		expect(response.status).toBe(302);
		expect(seen.at(-1)!.url).toBe("/moved");
	});

	it("gives up after the timeout", async () => {
		await expect(
			serverFetch(`${base}/slow`, { timeoutMs: 50 }),
		).rejects.toThrow(/timeout|aborted/i);
	});
});
