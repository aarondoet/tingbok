import { expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { instanceRulesDeps } from "./instance.ts";

vi.mock("../db/index.ts", () => ({ db: () => "app-pool" }));
vi.mock("../jobs/index.ts", () => ({ jobs: () => "queue" }));
vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	hookEngine: { core: "core-hooks" },
}));
vi.mock("#lib/plugin-runtime/live.ts", () => ({
	pluginRunning: (id: string) => id === "builtin:mail",
}));

it("reads the instance's database, hooks, queue and plugins when it is asked", () => {
	const deps = instanceRulesDeps();
	expect(deps).toMatchObject({
		database: "app-pool",
		hooks: "core-hooks",
		jobs: "queue",
	});
	expect(deps.clock()).toBeInstanceOf(Temporal.Instant);
	expect(deps.running("builtin:mail")).toBe(true);
	expect(deps.running("builtin:people")).toBe(false);
});
