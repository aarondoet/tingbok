import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Code.example.svelte";
import Code from "./Code.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Code", () => {
	it("renders a code element", async () => {
		const screen = await render(Example);
		expect(screen.container.querySelector("code")!.textContent).toContain(
			"- [x]",
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Code, {
			class: "mt-2",
			title: "t",
			children: text("x"),
		});
		const element = screen.container.querySelector("[title=t]")!;
		expect(element.tagName).toBe("CODE");
		expect(element.className).toContain("mt-2");
	});
});
