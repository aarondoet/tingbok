import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import CtaMessage from "../../../../tests/fixtures/i18n/CtaMessage.svelte";
import PartialMessage from "../../../../tests/fixtures/i18n/PartialMessage.svelte";

describe("Message", () => {
	it("renders nested markup through snippets, with options", async () => {
		const screen = await render(CtaMessage, { locale: "en", url: "/docs" });
		const link = screen.getByRole("link", { name: "the documentation" });
		await expect.element(link).toHaveAttribute("href", "/docs");
		await expect
			.element(link.getByText("documentation"))
			.toHaveProperty("tagName", "STRONG");
		await expect
			.element(screen.getByRole("button", { name: "ask an admin" }))
			.toBeVisible();
		expect(screen.container.querySelector("p")!.textContent).toBe(
			"Read the documentation or ask an admin.",
		);
		expect(screen.container.querySelectorAll("br")).toHaveLength(1);
		await expectNoAxeViolations(screen.container);
	});

	it("renders the definition of the requested locale", async () => {
		const screen = await render(CtaMessage, { locale: "de" });
		await expect
			.element(screen.getByRole("link", { name: "die Dokumentation" }))
			.toBeVisible();
	});

	it("renders only the children of tags without a snippet", async () => {
		const screen = await render(PartialMessage, { locale: "en" });
		expect(screen.container.querySelector("p")!.innerHTML).not.toContain("<a");
		expect(screen.container.textContent).toBe(
			"Read the documentation or ask an admin.",
		);
	});

	it("keeps HTML in a message as text", async () => {
		const screen = await render(CtaMessage, {
			locale: "en",
			url: '"><script>alert(1)</script>',
		});
		await expect
			.element(screen.getByRole("link"))
			.toHaveAttribute("href", '"><script>alert(1)</script>');
		expect(screen.container.querySelector("script")).toBeNull();
	});
});
