/*
 * The mention adapters: the hook payloads carry the context, and the claims the hooks
 * return are tiered and ranked by the syntax layer.
 */
import type { MentionClaim } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
	type RunMentionHook,
	mentionResolverFrom,
	mentionSuggesterFrom,
} from "./mentions.ts";

const claim: MentionClaim = {
	tier: "registry",
	kind: "person",
	id: "ann",
	label: "Ann",
	pluginId: "builtin:people",
};

describe("mentionResolverFrom", () => {
	it("asks mention.resolve with the name and the context, and returns the claims", async () => {
		const run = vi.fn<RunMentionHook>(async () => [claim]);
		const resolve = mentionResolverFrom(run);
		expect(
			await resolve("ann", {
				field: "assignees",
				protocolId: "p1",
				typeId: "board",
			}),
		).toEqual([claim]);
		expect(run).toHaveBeenCalledWith("mention.resolve", {
			field: "assignees",
			protocolId: "p1",
			typeId: "board",
			name: "ann",
		});
	});
});

describe("mentionSuggesterFrom", () => {
	it("flattens every provider's list and ranks it by tier", async () => {
		const field: MentionClaim = {
			...claim,
			tier: "field",
			id: "eve",
			label: "Eve",
		};
		const run = vi.fn<RunMentionHook>(async () => [[claim], [field]]);
		const suggest = mentionSuggesterFrom(run);
		expect(await suggest("a", { protocolId: "p1", typeId: "board" })).toEqual([
			field,
			claim,
		]);
		expect(run).toHaveBeenCalledWith("mention.suggest", {
			protocolId: "p1",
			typeId: "board",
			query: "a",
		});
	});
});
