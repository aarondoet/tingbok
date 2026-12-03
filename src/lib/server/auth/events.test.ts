import { describe, expect, it, vi } from "vitest";
import { logger } from "../log.ts";
import { emitLogin } from "./events.ts";

describe("emitLogin", () => {
	it("logs the sign-in as the auth.login hook until the hooks engine exists", () => {
		const info = vi.fn();
		emitLogin({ userId: "u1", sessionId: "s1" }, { info });
		expect(info).toHaveBeenCalledExactlyOnceWith(
			{ hook: "auth.login", userId: "u1", sessionId: "s1" },
			"User signed in",
		);
	});

	it("uses the app's logger by default", () => {
		const info = vi.spyOn(logger, "info").mockImplementation(() => {});
		emitLogin({ userId: "u1", sessionId: "s1" });
		expect(info).toHaveBeenCalledOnce();
		info.mockRestore();
	});
});
