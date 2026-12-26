import { describe, expect, it, vi } from "vitest";
import type { Config } from "../config.ts";
import { auth, setAuth, startAuth } from "./index.ts";

const pool = { marker: "pool" };
vi.mock("../db/index.ts", () => ({ db: () => pool }));
const createAuth = vi.hoisted(() => vi.fn((options: unknown) => ({ options })));
vi.mock("./auth.ts", () => ({ createAuth }));

describe("the instance's authentication", () => {
	it("is used only after it was started", () => {
		setAuth(undefined);
		expect(() => auth()).toThrow("Authentication was used before startAuth()");
	});

	it("is created from the configuration and the pool", () => {
		const config = { publicUrl: "http://localhost" } as Config;
		startAuth(config);
		const options = { config, db: pool, refuseLogin: expect.any(Function) };
		expect(createAuth).toHaveBeenCalledWith(options);
		expect(auth()).toEqual({ options });
	});
});
