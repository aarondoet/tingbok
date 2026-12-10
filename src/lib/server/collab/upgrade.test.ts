import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ handle: vi.fn(() => true) }));
vi.mock("./index.ts", () => ({ handleCollabUpgrade: mocks.handle }));

const { handleUpgrade } = await import("./upgrade.ts");

describe("the upgrade handler the entry registers", () => {
	it("hands the upgrade to the collaboration server", () => {
		const req = {} as never;
		const socket = {} as never;
		const head = Buffer.alloc(0);
		expect(handleUpgrade(req, socket, head)).toBe(true);
		expect(mocks.handle).toHaveBeenCalledWith(req, socket, head);
	});
});
