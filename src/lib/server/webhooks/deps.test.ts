import { parseOutboundPolicy } from "#lib/server/http/outbound-policy.ts";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	config: vi.fn(),
	jobs: vi.fn(() => "the queue"),
}));

vi.mock("../startup.ts", () => ({ config: mocks.config }));
vi.mock("../jobs/index.ts", () => ({ jobs: mocks.jobs }));

const { webhookDeps } = await import("./deps.ts");

describe("the webhook dependencies of the instance", () => {
	it("reads the settings key, the private-target switch and the queue", () => {
		mocks.config.mockReturnValue({
			settingsEncryptionKey: { reveal: () => new Uint8Array([7, 8]) },
			webhooks: { policy: parseOutboundPolicy("*") },
		});
		expect(webhookDeps()).toEqual({
			settingsKey: new Uint8Array([7, 8]),
			policy: parseOutboundPolicy("*"),
			jobs: "the queue",
		});
	});
});
