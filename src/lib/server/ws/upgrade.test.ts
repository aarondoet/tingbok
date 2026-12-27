import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ collab: vi.fn(), live: vi.fn() }));
vi.mock("../collab/index.ts", () => ({ handleCollabUpgrade: mocks.collab }));
vi.mock("../live/index.ts", () => ({ handleLiveUpgrade: mocks.live }));

const { handleUpgrade } = await import("./upgrade.ts");

const req = {} as never;
const socket = {} as never;
const head = Buffer.alloc(0);

beforeEach(() => {
	mocks.collab.mockReset().mockReturnValue(false);
	mocks.live.mockReset().mockReturnValue(false);
});

describe("the upgrade handler the entry registers", () => {
	it("hands the upgrade to the collaboration server", () => {
		mocks.collab.mockReturnValue(true);
		expect(handleUpgrade(req, socket, head, "192.0.2.1")).toBe(true);
		expect(mocks.collab).toHaveBeenCalledWith(req, socket, head);
		expect(mocks.live).not.toHaveBeenCalled();
	});

	it("hands what is not for it to the live server, with the client's address", () => {
		mocks.live.mockReturnValue(true);
		expect(handleUpgrade(req, socket, head, "192.0.2.1")).toBe(true);
		expect(mocks.live).toHaveBeenCalledWith(req, socket, head, "192.0.2.1");
	});

	it("declines what is for neither", () => {
		expect(handleUpgrade(req, socket, head, undefined)).toBe(false);
	});
});
