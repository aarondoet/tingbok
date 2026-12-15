import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { Actor } from "../permissions/types.ts";
import { publishProtocol } from "../protocols/publish.ts";
import { apiWrites, publishFromApi } from "./writes.ts";

vi.mock("../protocols/publish.ts", () => ({
	publishProtocol: vi.fn(async () => {}),
}));

useLocale("en");

const KEY: Actor = { kind: "token", id: "key-1", scopes: new Set() };
const PUBLISH = {
	protocolId: "p1",
	version: 3,
	auditRequest: { ip: "192.0.2.1" },
	locale: "de",
};

const publishDeps = vi.fn(async () => ({ deps: true }) as never);

beforeEach(() => {
	vi.mocked(publishProtocol).mockClear();
	publishDeps.mockClear();
});

describe("publishing through the API", () => {
	it("runs the publish flow for the key, at the version the key names, in the request's locale", async () => {
		await publishFromApi({ publishDeps }, { ...PUBLISH, actor: KEY });
		expect(publishDeps).toHaveBeenCalledWith("de");
		expect(publishProtocol).toHaveBeenCalledWith({ deps: true }, "p1", {
			actor: { kind: "token", id: "key-1" },
			request: { ip: "192.0.2.1" },
			expectedVersion: 3,
		});
	});

	it("refuses an actor that is not an API key, before any publish", async () => {
		for (const actor of [
			{ kind: "anonymous" } as Actor,
			{ kind: "system" } as Actor,
		]) {
			const failure = await publishFromApi(
				{ publishDeps },
				{ ...PUBLISH, actor },
			).then(
				() => undefined,
				(error: unknown) => error,
			);
			expect(failure).toMatchObject({ status: 401 });
		}
		expect(publishProtocol).not.toHaveBeenCalled();
	});

	it("is the write set the operations use, with its append and publish", async () => {
		const appendToItem = vi.fn(async () => ({ anchor: "one" }));
		const writes = apiWrites({ publishDeps, appendToItem });
		expect(writes.appendToItem).toBe(appendToItem);
		await writes.publish({ ...PUBLISH, actor: KEY });
		expect(publishProtocol).toHaveBeenCalledTimes(1);
	});
});
