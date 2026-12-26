import { HookAbort, type Hooks } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "../db/client.ts";
import { logger } from "../log.ts";
import { emitLogin, hookLoginGate, hookUserEvents } from "./events.ts";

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

describe("hookUserEvents", () => {
	const tx = {} as Transaction;

	it("runs each user event as its after point, in the transaction of the change", async () => {
		const run = vi.fn(async () => undefined);
		const events = hookUserEvents({ run } as unknown as Hooks);
		const created = {
			userId: "u1",
			name: "Ida",
			email: "ida@example.org",
			locale: "de",
		};
		await events.userCreated(tx, created);
		await events.userUpdated(tx, { userId: "u1", changed: ["name"] });
		await events.userDeleted(tx, { userId: "u1" });
		const change = {
			userId: "u1",
			groups: ["member"],
			added: ["member"],
			removed: ["admin"],
		};
		await events.groupChanged(tx, change);
		expect(run.mock.calls).toEqual([
			["user.created", created, { tx }],
			["user.updated", { userId: "u1", changed: ["name"] }, { tx }],
			["user.deleted", { userId: "u1" }, { tx }],
			["group.changed", change, { tx }],
		]);
	});
});

describe("the gate of a sign-in", () => {
	const gate = (run: () => Promise<unknown>) =>
		hookLoginGate({ run: vi.fn(run) } as never)("u", "de");

	it("lets a sign-in through that no plugin refuses", async () => {
		expect(await gate(async () => ({ userId: "u" }))).toBeUndefined();
	});

	it("answers with the reason in the visitor's language", async () => {
		const reason = Object.assign(
			(_inputs: object, { locale }: { locale: string }) => `Nein (${locale})`,
			{ key: "reason" },
		);
		expect(
			await gate(async () => {
				throw new HookAbort(reason as never);
			}),
		).toBe("Nein (de)");
	});

	it("passes any other failure on", async () => {
		await expect(
			gate(() => Promise.reject(new Error("no engine"))),
		).rejects.toThrow("no engine");
	});
});
