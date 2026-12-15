import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import type { DiffSegment } from "./diff.ts";
import HistoryText from "./HistoryText.svelte";

useLocale("en");

const at = "2026-12-11T10:00:00Z";
const user = (userId: string | null): DiffSegment["author"] => ({
	kind: "user",
	userId,
});
const segments = (): DiffSegment[] => [
	{ change: "same", text: "kept\n", author: user("u1"), at },
	{ change: "removed", text: "gone\n", author: { kind: "system" }, at },
	{ change: "added", text: "new\n", author: user("u2"), at },
	{ change: "same", text: "old\n", author: { kind: "unknown" }, at: null },
	{ change: "same", text: "left\n", author: user(null), at },
];
const users = [
	{ id: "u1", name: "Ana" },
	{ id: "u2", name: "Ben" },
];

describe("HistoryText", () => {
	it("marks insertions and deletions, names every author once and titles each piece", async () => {
		const screen = await render(HistoryText, {
			segments: segments(),
			users,
		} as never);
		expect(screen.container.querySelector("ins")?.textContent).toBe("new\n");
		expect(screen.container.querySelector("del")?.textContent).toBe("gone\n");
		const legend = screen.container.querySelector("ul")?.textContent ?? "";
		for (const name of [
			"Ana",
			"Ben",
			"The system",
			"Unknown author",
			"A deleted user",
		]) {
			expect(legend).toContain(name);
		}
		expect(
			screen.container.querySelector("ins")?.getAttribute("title"),
		).toContain("Written by Ben");
		expect(
			screen.container
				.querySelector("pre span:nth-of-type(2)")
				?.getAttribute("title"),
		).toBe("Unknown author");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("keeps rendering when the same segments arrive again, and when they change", async () => {
		const screen = await render(HistoryText, {
			segments: segments(),
			users,
		} as never);
		await screen.rerender({ segments: segments(), users: [...users] } as never);
		const changed = segments();
		changed[0] = { ...changed[0]!, text: "kept and more\n" };
		await screen.rerender({ segments: changed, users } as never);
		expect(screen.container.textContent).toContain("kept and more");
		// The same pieces with other authors and other kinds of change: the marks follow.
		const swapped = segments().map((segment, index) => ({
			...segment,
			change: (["added", "same", "removed", "added", "same"] as const)[index]!,
			author: user(`other-${index}`),
		}));
		await screen.rerender({
			segments: swapped,
			users: users.map((entry) => ({ ...entry, id: "other-0" })),
		} as never);
		expect(screen.container.querySelectorAll("ins")).toHaveLength(2);
	});

	it("shows no legend for an empty text", async () => {
		const screen = await render(HistoryText, {
			segments: [],
			users: [],
		} as never);
		expect(screen.container.querySelector("ul")).toBeNull();
		expect(screen.container.querySelector("pre")?.textContent).toBe("");
	});

	it("names an API key's writes as the API key, never by a user name", async () => {
		const screen = await render(HistoryText, {
			segments: [
				{
					change: "added",
					text: "via api\n",
					author: { kind: "api", keyId: "key-1" },
					at,
				},
			] satisfies DiffSegment[],
			users,
		} as never);
		expect(screen.container.querySelector("ul")?.textContent).toContain(
			"An API key",
		);
		expect(
			screen.container.querySelector("ins")?.getAttribute("title"),
		).toContain("Written by An API key");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
