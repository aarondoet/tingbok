import { beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.fn(async () => ({
	kind: "ended" as const,
	reason: "expired" as const,
}));
const database = { marker: "db" };

vi.mock("../auth/index.ts", () => ({ auth: () => ({ groups: { current } }) }));
vi.mock("../db/index.ts", () => ({ db: () => database }));
vi.mock("../permissions/index.ts", () => ({ loadPolicy: vi.fn() }));

const { protocolAccessDeps } = await import("./index.ts");

describe("protocolAccessDeps", () => {
	beforeEach(() => {
		current.mockClear();
	});

	it("uses this instance's database, policy and group snapshots", async () => {
		const deps = protocolAccessDeps();
		expect(deps.database).toBe(database);
		await expect(deps.groups.current("user-1")).resolves.toEqual({
			kind: "ended",
			reason: "expired",
		});
		expect(current).toHaveBeenCalledWith("user-1");
	});
});
