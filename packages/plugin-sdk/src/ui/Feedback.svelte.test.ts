import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import AlertExample from "./Alert.example.svelte";
import BadgeExample from "./Badge.example.svelte";
import LoadingExample from "./Loading.example.svelte";

describe("Alert", () => {
	it("shows every kind with its own icon, accessible in both themes", async () => {
		const screen = await render(AlertExample);
		const icons = [...screen.container.querySelectorAll("svg path")].map(
			(path) => path.getAttribute("d"),
		);
		expect(new Set(icons).size).toBe(4);
		expect(screen.getByRole("alert").element().textContent).toMatch(
			/Not saved\s*The server is unreachable\./,
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

describe("Badge", () => {
	it("shows every colour, accessible in both themes", async () => {
		const screen = await render(BadgeExample);
		await expect.element(screen.getByText("Draft")).toBeVisible();
		expect(
			screen.getByText("Draft").element().querySelector("svg"),
		).not.toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

describe("Spinner and Skeleton", () => {
	it("announce loading and hide the placeholders", async () => {
		const screen = await render(LoadingExample);
		expect(screen.getByRole("status").element().textContent).toContain(
			"Loading protocols…",
		);
		const skeletons = screen.container.querySelectorAll(
			'[aria-hidden="true"].block',
		);
		expect(skeletons).toHaveLength(3);
		expect(skeletons[1]!.className).toContain("w-2/3");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
