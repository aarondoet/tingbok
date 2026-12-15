import { describe, expect, it, vi } from "vitest";
import type { CollabServer, CollabServerDeps } from "./server.ts";

const mocks = vi.hoisted(() => ({
	server: undefined as CollabServer | undefined,
	createCollabServer: vi.fn(),
	getSession: vi.fn(),
	findFirst: vi.fn(),
	rateLimit: vi.fn(),
	loadPolicy: vi.fn(),
	logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
	has: vi.fn(),
	run: vi.fn(),
}));

vi.mock("../../plugin-runtime/instance.ts", () => ({
	hookEngine: { has: mocks.has, core: { run: mocks.run } },
}));

vi.mock("./server.ts", () => ({
	createCollabServer: mocks.createCollabServer,
}));
vi.mock("../auth/index.ts", () => ({
	auth: () => ({
		api: { getSession: mocks.getSession },
		groups: { current: vi.fn() },
	}),
}));
vi.mock("../bus/index.ts", () => ({ bus: () => ({ publish: vi.fn() }) }));
vi.mock("../db/index.ts", () => ({
	db: () => ({ query: { protocol: { findFirst: mocks.findFirst } } }),
}));
vi.mock("../jobs/index.ts", () => ({ jobs: () => ({ enqueue: vi.fn() }) }));
vi.mock("../log.ts", () => ({ logger: mocks.logger }));
vi.mock("../permissions/index.ts", () => ({
	loadPolicy: mocks.loadPolicy,
	TYPE_ACCESS_TOPIC: "type-access",
}));
vi.mock("../ratelimit/index.ts", () => ({ rateLimit: mocks.rateLimit }));

const {
	beforeStore,
	collabConnections,
	handleCollabUpgrade,
	notifyOpenRooms,
	startCollab,
	stopCollab,
} = await import("./index.ts");

const config = {
	publicUrl: "https://tingbok.example/some/path",
	auth: { groups: { refreshIntervalSeconds: 300 } },
} as never;

describe("the collaboration server of the instance", () => {
	let server: {
		handleUpgrade: ReturnType<typeof vi.fn>;
		count: ReturnType<typeof vi.fn>;
		drain: ReturnType<typeof vi.fn>;
		notifyRooms: ReturnType<typeof vi.fn>;
	};

	it("has no server, connections or upgrades before it starts", async () => {
		expect(collabConnections()).toBe(0);
		expect(() => notifyOpenRooms("p-0")).not.toThrow();
		expect(handleCollabUpgrade({} as never, {} as never, Buffer.alloc(0))).toBe(
			false,
		);
		await expect(stopCollab()).resolves.toBeUndefined();
	});

	it("starts the server with the instance's services and the app's origin", async () => {
		server = {
			handleUpgrade: vi.fn(() => true),
			count: vi.fn(() => 3),
			drain: vi.fn(async () => undefined),
			notifyRooms: vi.fn(),
		};
		mocks.createCollabServer.mockReturnValue(server);
		startCollab(config);
		const deps = mocks.createCollabServer.mock.calls[0]![0] as CollabServerDeps;
		expect(deps.origin).toBe("https://tingbok.example");
		expect(deps.groupsRefreshSeconds).toBe(300);
		expect(deps.accessTopic).toBe("type-access");
		expect(deps.log).toBe(mocks.logger);

		mocks.findFirst.mockResolvedValue({
			id: "p",
			typeId: "t",
			status: "draft",
		});
		await expect(deps.access.loadProtocol("p")).resolves.toEqual({
			id: "p",
			typeId: "t",
			status: "draft",
		});
		expect(mocks.findFirst).toHaveBeenCalledWith({
			columns: { id: true, typeId: true, status: true },
			where: { id: "p" },
		});
		expect(deps.access.loadPolicy).toBe(mocks.loadPolicy);

		mocks.rateLimit.mockResolvedValue({ allowed: false });
		await expect(deps.consumeBudget("user-1")).resolves.toBe(false);
		expect(mocks.rateLimit).toHaveBeenCalledWith({
			key: "collab-budget:user-1",
			limit: 3000,
			windowSeconds: 60,
		});

		mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
		await expect(deps.session(new Headers())).resolves.toBe("user-1");
		mocks.getSession.mockResolvedValue(null);
		await expect(deps.session(new Headers())).resolves.toBeUndefined();

		const req = {} as never;
		const socket = {} as never;
		expect(handleCollabUpgrade(req, socket, Buffer.alloc(0))).toBe(true);
		expect(server.handleUpgrade).toHaveBeenCalledWith(
			req,
			socket,
			expect.any(Buffer),
		);
		expect(collabConnections()).toBe(3);
	});

	it("tells the open rooms of a protocol about a write of this instance, once the server runs", async () => {
		server.notifyRooms = vi.fn();
		notifyOpenRooms("p-1");
		expect(server.notifyRooms).toHaveBeenCalledWith("p-1");
	});

	it("drains the server once, when the instance stops", async () => {
		await stopCollab();
		expect(server.drain).toHaveBeenCalledTimes(1);
		expect(handleCollabUpgrade({} as never, {} as never, Buffer.alloc(0))).toBe(
			false,
		);
		await stopCollab();
		expect(server.drain).toHaveBeenCalledTimes(1);
	});
});

describe("document.before-store of the instance", () => {
	it("is active while a handler runs, and answers the text the handlers leave", async () => {
		mocks.has.mockReturnValue(true);
		expect(beforeStore.active()).toBe(true);
		expect(mocks.has).toHaveBeenCalledWith("document.before-store", "before");
		mocks.run.mockResolvedValue({
			protocolId: "p",
			typeId: "t",
			text: "patched",
		});
		expect(
			await beforeStore.run({ protocolId: "p", typeId: "t", text: "text" }),
		).toBe("patched");
		expect(mocks.run).toHaveBeenCalledWith("document.before-store", {
			protocolId: "p",
			typeId: "t",
			text: "text",
		});
	});
});
