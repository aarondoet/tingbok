import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	view: vi.fn(),
	run: vi.fn(async (_actor: unknown, fn: () => unknown) => fn()),
	warn: vi.fn(),
}));
vi.mock("./instance.ts", () => ({ registrations: { view: mocks.view } }));
vi.mock("./acting.ts", () => ({ acting: { run: mocks.run } }));
vi.mock("../server/log.ts", () => ({ logger: { warn: mocks.warn } }));

const { liveBlockViewDeps } = await import("./block-views.ts");

beforeEach(() => vi.clearAllMocks());

describe("the block views of this instance", () => {
	it("are the loaders its running plugins defined, run for the reader", async () => {
		const loader = {};
		mocks.view.mockReturnValue(loader);
		const deps = liveBlockViewDeps();
		expect(deps.view("acme:notes", "note")).toBe(loader);
		expect(mocks.view).toHaveBeenCalledWith("acme:notes", "note");
		const reader = { kind: "anonymous" } as const;
		await expect(deps.run(reader, async () => "data")).resolves.toBe("data");
		expect(mocks.run).toHaveBeenCalledWith(reader, expect.any(Function));
	});

	it("log why a block is shown without its view", () => {
		const details = { plugin: "acme:notes", lang: "note" };
		liveBlockViewDeps().warn(details as never);
		expect(mocks.warn).toHaveBeenCalledWith(details, expect.any(String));
	});
});
