import { describe, expect, it, vi } from "vitest";

const appendUpdateIn = vi.fn();
const notifyOpenRooms = vi.fn();
vi.mock("../db/index.ts", () => ({ db: () => "pool" }));
vi.mock("../collab/index.ts", () => ({ appendUpdateIn, notifyOpenRooms }));
vi.mock("../../plugin-runtime/instance.ts", () => ({
	hookEngine: { core: "core hooks" },
	activePluginIds: () => [],
}));

const { coreRegistry, instanceIndexerDeps } = await import("./index.ts");

describe("the instance's indexer dependencies", () => {
	it("use the instance's database, collaboration append and hooks, and the core syntax", async () => {
		const deps = await instanceIndexerDeps();

		expect(deps.database).toBe("pool");
		expect(deps.appendIn).toBe(appendUpdateIn);
		expect(deps.afterCommit).toBe(notifyOpenRooms);
		expect(deps.hooks).toBe("core hooks");
		expect((await deps.registry()).registrations).toEqual(
			coreRegistry().registrations,
		);
		expect(await deps.context()).toMatchObject({ locale: "en" });
		expect(typeof (await deps.context()).timeZone).toBe("string");
	});
});
