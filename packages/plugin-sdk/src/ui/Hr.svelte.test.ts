import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Hr.example.svelte";
import Hr from "./Hr.svelte";

describe("Hr", () => {
	it("renders a thematic break", async () => {
		const screen = await render(Example);
		await expect.element(screen.getByRole("separator")).toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Hr, { class: "my-4", id: "break" });
		const hr = screen.container.querySelector("hr")!;
		expect(hr.id).toBe("break");
		expect(hr.className).toContain("my-4");
	});
});
