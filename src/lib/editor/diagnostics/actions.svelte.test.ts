import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createSessionUndo } from "../undo.ts";
import { outcomeMessage, runAction } from "./actions.ts";

useLocale("en");

describe("outcomeMessage", () => {
	it("tells what each outcome did", () => {
		const said = (
			status: Parameters<typeof outcomeMessage>[1],
			action = "instance",
		) => outcomeMessage(action as "instance", status, "Image without alt text");
		expect(said("applied")).toBe("Ignored: Image without alt text");
		expect(said("applied", "remove")).toBe(
			"Ignore removed: Image without alt text",
		);
		expect(said("unchanged")).toContain("already ignores this");
		expect(said("reason-required")).toContain("reason");
		expect(said("reason-conflict")).toContain("different reason");
		expect(said("unwritable-reason")).toContain("cannot be written");
		expect(said("failed")).toContain("refused");
		expect(said("unavailable")).toContain("has changed");
	});
});

describe("runAction", () => {
	const registry = createSyntaxRegistry([]);
	const text = "---\ndate: 2026-01-01\n---\n\n## Item\n\n![](a.png)\n";
	const target = {
		ruleId: "core/image-alt",
		level: "warn" as const,
		anchor: {
			startLine: 7,
			endLine: 7,
			offsets: { start: text.indexOf("![]"), end: text.indexOf("![]") + 3 },
		},
	};

	it("writes with the user's origin, as one undo step, with or without an undo manager", () => {
		for (const withUndo of [true, false]) {
			const doc = new Y.Doc();
			const ytext = doc.get("source");
			ytext.insert(0, text);
			const origin = {};
			const undoManager = withUndo ? createSessionUndo(ytext, {}) : undefined;
			const seen: unknown[] = [];
			doc.on("afterTransaction", (transaction: { origin: unknown }) =>
				seen.push(transaction.origin),
			);
			const status = runAction(
				{ ytext, registry, origin, undoManager },
				target,
				"instance",
				undefined,
			);
			expect(status).toBe("applied");
			expect(seen).toEqual([origin]);
			if (undoManager !== undefined) {
				undoManager.undo();
				expect(ytext.toString()).toBe(text);
			}
		}
	});
});
