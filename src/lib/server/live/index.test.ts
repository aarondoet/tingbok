import { describe, expect, it, vi } from "vitest";
import type { LiveServerDeps } from "./server.ts";

const mocks = vi.hoisted(() => ({
	create: vi.fn(),
	getSession: vi.fn(),
	rateLimit: vi.fn(),
	liveTopic: vi.fn(),
	groups: { current: vi.fn() },
	bus: {},
}));
vi.mock("./server.ts", () => ({ createLiveServer: mocks.create }));
vi.mock("../auth/index.ts", () => ({
	auth: () => ({ api: { getSession: mocks.getSession }, groups: mocks.groups }),
}));
vi.mock("../bus/index.ts", () => ({ bus: () => mocks.bus }));
vi.mock("../ratelimit/index.ts", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("../log.ts", () => ({ logger: {} }));
vi.mock("../../plugin-runtime/instance.ts", () => ({
	registrations: { liveTopic: mocks.liveTopic },
}));

const { handleLiveUpgrade, startLive, stopLive } = await import("./index.ts");

const req = {} as never;
const socket = {} as never;
const head = Buffer.alloc(0);

describe("the live server of the instance", () => {
	it("serves nothing before it starts, and stops without having started", async () => {
		expect(handleLiveUpgrade(req, socket, head, undefined)).toBe(false);
		await expect(stopLive()).resolves.toBeUndefined();
	});

	it("runs with the instance's services and the app's origin until it stops", async () => {
		const server = { handleUpgrade: vi.fn(() => true), drain: vi.fn() };
		mocks.create.mockReturnValue(server);
		startLive({
			publicUrl: "https://tingbok.example/some/path",
			auth: { groups: { refreshIntervalSeconds: 300 } },
		} as never);
		const deps = mocks.create.mock.calls[0]![0] as LiveServerDeps;
		expect(deps).toMatchObject({
			origin: "https://tingbok.example",
			groupsRefreshSeconds: 300,
			groups: mocks.groups,
			bus: mocks.bus,
		});
		mocks.liveTopic.mockReturnValue("found");
		expect(deps.topic("acme:polls/poll")).toBe("found");
		mocks.getSession.mockResolvedValueOnce({ user: { id: "ada" } });
		await expect(deps.session(new Headers())).resolves.toBe("ada");
		mocks.getSession.mockResolvedValueOnce(null);
		await expect(deps.session(new Headers())).resolves.toBeUndefined();
		mocks.rateLimit.mockResolvedValue({ allowed: false });
		const rule = { key: "k", limit: 1, windowSeconds: 1 };
		await expect(deps.consume(rule)).resolves.toBe(false);
		expect(mocks.rateLimit).toHaveBeenCalledWith(rule);

		expect(handleLiveUpgrade(req, socket, head, "192.0.2.1")).toBe(true);
		expect(server.handleUpgrade).toHaveBeenCalledWith(
			req,
			socket,
			head,
			"192.0.2.1",
		);
		await stopLive();
		expect(server.drain).toHaveBeenCalledOnce();
		expect(handleLiveUpgrade(req, socket, head, undefined)).toBe(false);
	});
});
