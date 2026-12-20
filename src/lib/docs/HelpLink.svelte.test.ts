import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import HelpLink from "./HelpLink.svelte";

const props = { topic: "webhooks", subject: "Webhooks" } as const;

describe("HelpLink in English", () => {
	useLocale("en");

	it("leads to the section of its topic and names the subject", async () => {
		const screen = await render(HelpLink, props);
		const link = screen.getByRole("link", { name: "Help: Webhooks" });
		await expect.element(link).toHaveAttribute("href", "/docs/webhooks");
		expect(link.element().textContent.trim()).toBe("Help");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("is large enough for each pointer", async () => {
		await forEachPointer(async (mode) => {
			const screen = await render(HelpLink, props);
			const { height } = screen
				.getByRole("link")
				.element()
				.getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "fine" ? 24 : 44);
			screen.unmount();
		});
	});
});

describe("HelpLink in German", () => {
	useLocale("de");

	it("is translated", async () => {
		const screen = await render(HelpLink, props);
		await expect
			.element(screen.getByRole("link", { name: "Hilfe: Webhooks" }))
			.toBeVisible();
	});
});
