import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Img.example.svelte";
import Img from "./Img.svelte";

describe("Img", () => {
	it("renders described and decorative images", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("img", { name: "A blue square" }))
			.toBeVisible();
		const decorative = screen.container.querySelectorAll("img")[1]!;
		expect(decorative.getAttribute("alt")).toBe("");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Img, {
			src: "data:,",
			alt: "x",
			class: "rounded",
			loading: "lazy",
		});
		const img = screen.container.querySelector("img")!;
		expect(img.loading).toBe("lazy");
		expect(img.className).toContain("rounded");
	});
});
