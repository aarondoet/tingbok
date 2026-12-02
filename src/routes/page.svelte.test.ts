import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Page from "./+page.svelte";

it("renders the main landmark without accessibility violations", async () => {
	const screen = await render(Page);
	await expect.element(screen.getByRole("main")).toBeInTheDocument();
	await expectNoAxeViolations(screen.container);
});
