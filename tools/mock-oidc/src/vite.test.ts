import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "./server.ts";
import { isMockRunning, mockOidcDev } from "./vite.ts";

const keyFile = join(mkdtempSync(join(tmpdir(), "mock-oidc-vite-")), "key.pem");
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	await new Promise((resolve) => server.close(resolve));
	return port;
}

function fakeDevServer() {
	const httpServer = new EventEmitter();
	const info = vi.fn();
	const server = {
		config: { logger: { info } },
		httpServer,
	} as unknown as ViteDevServer;
	return { server, httpServer, info };
}

async function configure(env: Record<string, string | undefined>) {
	const plugin = mockOidcDev(env);
	const dev = fakeDevServer();
	const hook = plugin.configureServer as (
		server: ViteDevServer,
	) => Promise<void>;
	await hook(dev.server);
	return dev;
}

describe("mockOidcDev", () => {
	it("applies only to the dev server", () => {
		expect(mockOidcDev({}).apply).toBe("serve");
	});

	it("starts the mock with the dev server and stops it with the dev server", async () => {
		const port = await freePort();
		const { httpServer, info } = await configure({
			MOCK_OIDC_PORT: String(port),
			MOCK_OIDC_KEY_FILE: keyFile,
		});
		cleanups.push(() => void httpServer.emit("close"));
		expect(await isMockRunning(port)).toBe(true);
		expect(info).toHaveBeenCalledWith(
			`Mock OIDC provider: http://localhost:${port}`,
		);

		httpServer.emit("close");
		await vi.waitFor(async () => expect(await isMockRunning(port)).toBe(false));
	});

	it("reuses a mock that is already running on the port", async () => {
		const running: RunningMockOidc = await startMockOidc(
			{ ...defaultOptions({}), keyFile },
			{ port: 0, host: "127.0.0.1" },
		);
		cleanups.push(() => running.close());
		const port = Number(new URL(running.url).port);

		const { httpServer, info } = await configure({
			MOCK_OIDC_PORT: String(port),
			MOCK_OIDC_KEY_FILE: keyFile,
		});
		expect(info).toHaveBeenCalledWith(
			`Mock OIDC provider: reusing the one on port ${port}`,
		);
		// Closing the dev server leaves the mock it did not start running.
		httpServer.emit("close");
		expect(await isMockRunning(port)).toBe(true);
	});

	it.each([{ MOCK_OIDC: "0" }, { VITEST: "true" }])(
		"does nothing with %o",
		async (env) => {
			const port = await freePort();
			const { info } = await configure({
				...env,
				MOCK_OIDC_PORT: String(port),
			});
			expect(info).not.toHaveBeenCalled();
			expect(await isMockRunning(port)).toBe(false);
		},
	);
});
