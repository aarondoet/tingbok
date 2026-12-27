import { describe, expect, it, vi } from "vitest";

const database = { marker: "db" };
const loadPolicy = vi.hoisted(() => vi.fn());

vi.mock("../db/index.ts", () => ({ db: () => database }));
vi.mock("../permissions/index.ts", () => ({ loadPolicy }));

const { protocolAccessDeps } = await import("./index.ts");

describe("protocolAccessDeps", () => {
	it("uses this instance's database and policy", () => {
		expect(protocolAccessDeps()).toEqual({ database, loadPolicy });
	});
});
