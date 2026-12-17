import type { ProtocolReader } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { loadProtocol } from "./indexing.ts";

const summary = (over: Record<string, unknown> = {}) => ({
	id: "p-1",
	slug: "p-1",
	typeId: "board",
	status: "published",
	hasInternal: false,
	title: "Budget meeting",
	...over,
});

/** A reader over the given protocol: what it reads is what the test passes in. */
function readerOf(options: {
	summary?: unknown;
	type?: unknown;
	texts?: Partial<Record<"public" | "internal", string | undefined>>;
}): ProtocolReader {
	return {
		get: async () => options.summary,
		getType: async () => options.type,
		readText: async (
			_id: string,
			{ version }: { version: "public" | "internal" },
		) => options.texts?.[version],
		listAttachments: async () => [],
	} as unknown as ProtocolReader;
}

describe("loadProtocol", () => {
	it("returns nothing for a protocol that does not exist", async () => {
		expect(await loadProtocol(readerOf({}), "p-missing")).toBeUndefined();
	});

	it("names a protocol by its type's name and reads it as not anonymous when the type says nothing", async () => {
		const loaded = await loadProtocol(
			readerOf({
				summary: summary(),
				type: { name: "Board", anonymousRead: undefined },
				texts: { public: "Public text." },
			}),
			"p-1",
		);
		expect(loaded).toMatchObject({
			typeName: "Board",
			anonymousRead: false,
			publicText: "Public text.",
		});
		expect(loaded).not.toHaveProperty("internalText");
	});

	it("falls back to the type's id as its name and to empty texts when a type or text is missing", async () => {
		const loaded = await loadProtocol(
			readerOf({
				summary: summary({ hasInternal: true }),
				type: undefined,
				texts: {},
			}),
			"p-1",
		);
		expect(loaded).toMatchObject({
			typeName: "board",
			anonymousRead: false,
			publicText: "",
			internalText: "",
		});
	});
});
