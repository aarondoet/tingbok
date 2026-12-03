import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "../db/client.ts";
import { logger } from "../log.ts";
import { emitLogin, loggedUserEvents } from "./events.ts";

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

describe("loggedUserEvents", () => {
	const tx = {} as Transaction;

	it("logs each user event as its hook, without personal data beyond the ids", async () => {
		const info = vi.fn();
		const events = loggedUserEvents({ info });
		await events.userCreated(tx, {
			userId: "u1",
			name: "Ida",
			email: "ida@example.org",
			locale: "de",
		});
		await events.userUpdated(tx, { userId: "u1", changed: ["name"] });
		await events.userDeleted(tx, { userId: "u1" });
		await events.groupChanged(tx, {
			userId: "u1",
			groups: ["member"],
			added: ["member"],
			removed: ["admin"],
		});
		expect(info.mock.calls).toEqual([
			[{ hook: "user.created", userId: "u1" }, "User created"],
			[
				{ hook: "user.updated", userId: "u1", changed: ["name"] },
				"User updated",
			],
			[{ hook: "user.deleted", userId: "u1" }, "User deleted"],
			[
				{
					hook: "group.changed",
					userId: "u1",
					added: ["member"],
					removed: ["admin"],
				},
				"User's groups changed",
			],
		]);
	});

	it("uses the app's logger by default", async () => {
		const info = vi.spyOn(logger, "info").mockImplementation(() => {});
		await loggedUserEvents().userDeleted(tx, { userId: "u1" });
		expect(info).toHaveBeenCalledOnce();
		info.mockRestore();
	});
});
