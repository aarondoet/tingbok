import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import Page from "./+page.svelte";

vi.mock("#lib/remote/locale.remote.ts", () => ({
	setLocale: {
		method: "POST",
		action: "?/remote=locale",
		fields: { locale: { as: () => ({ name: "locale" }), issues: () => [] } },
	},
}));

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

describe("the settings page", () => {
	it("offers the saved language as a plain form post", async () => {
		const screen = await render(Page, {
			data: {
				currentLocale: "de",
				languages: [
					{ locale: "de", label: "Deutsch 100%" },
					{ locale: "en", label: "English 100%" },
				],
			},
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Settings" }))
			.toBeVisible();
		await expect.element(screen.getByLabelText("Language")).toHaveValue("de");
		const form = screen.container.querySelector("form")!;
		expect(form.method).toBe("post");
		expect(form.getAttribute("action")).toBe("?/remote=locale");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("renders its heading and introduction in German", async () => {
		setContextProvider(() => ({ locale: "de", sources: [0], epoch: 0 }));
		const screen = await render(Page, {
			data: {
				currentLocale: "de",
				languages: [{ locale: "de", label: "Deutsch 100 %" }],
			},
		} as never);
		await expect
			.element(
				screen.getByRole("heading", {
					level: 1,
					name: "Einstellungen",
				}),
			)
			.toBeVisible();
		await expect
			.element(
				screen.getByText(
					"Wähle die Sprache für Tingbok und Nachrichten an dich.",
				),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
