import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
	APP_VERSION: undefined as string | undefined,
}));
vi.mock("$app/env/private", () => env);

afterEach(() => {
	env.APP_VERSION = undefined;
	vi.resetModules();
});

describe("appVersion", () => {
	it("is the package.json version by default", async () => {
		const { appVersion } = await import("./version.ts");
		expect(appVersion).toBe(__APP_VERSION__);
	});

	it("is APP_VERSION when set", async () => {
		env.APP_VERSION = "sha-abc1234";
		const { appVersion } = await import("./version.ts");
		expect(appVersion).toBe("sha-abc1234");
	});
});
