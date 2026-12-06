import { describe, expect, it, vi } from "vitest";
import { appendAudit } from "./log.ts";
import { auditHookFailed } from "./core.ts";

vi.mock("./log.ts", () => ({ appendAudit: vi.fn(async () => ({})) }));

describe("auditHookFailed", () => {
	it("records the failed hook as a system entry, trimming a long error", async () => {
		const writer = {} as never;
		await auditHookFailed(writer, {
			point: "user.deleted",
			owner: "core",
			handler: "hook:core.user.deleted.mail",
			error: "x".repeat(900),
		});
		expect(appendAudit).toHaveBeenCalledWith(
			writer,
			{
				action: "core:hook.failed",
				actor: { kind: "system" },
				target: { kind: "hook", id: "hook:core.user.deleted.mail" },
				metadata: {
					point: "user.deleted",
					owner: "core",
					error: "x".repeat(500),
				},
			},
			undefined,
		);
	});
});
