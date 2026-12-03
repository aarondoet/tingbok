import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../tests/helpers/axe.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import ErrorPage from "./+error.svelte";

const state = vi.hoisted(() => ({
	page: {
		status: 404,
		url: new URL("http://localhost/missing"),
		data: {
			i18n: { locale: "en", sources: [0], epoch: 0 },
			timeZone: "UTC",
			languages: [{ locale: "en", label: "English 100 %" }],
			version: "1.2.3",
			user: null,
		},
	},
}));
vi.mock("$app/state", () => state);

describe("the error page in English", () => {
	useLocale("en");

	it.each([
		[404, "Page not found"],
		[403, "No access"],
		[500, "Something went wrong"],
	])(
		"shows status %i in the frame, accessible in both themes",
		async (status, title) => {
			await page.viewport(1024, 768);
			state.page.status = status;
			const screen = await render(ErrorPage);
			await expect
				.element(screen.getByRole("heading", { level: 1, name: title }))
				.toBeVisible();
			await expect.element(screen.getByText(`Error ${status}`)).toBeVisible();
			await expect
				.element(screen.getByRole("link", { name: "Go to the home page" }))
				.toHaveAttribute("href", "/");
			await expect
				.element(screen.getByRole("navigation", { name: "Main" }))
				.toBeVisible();
			await expect.element(screen.getByText("Tingbok 1.2.3")).toBeVisible();
			expect(document.title).toBe(`${title} · Tingbok`);
			await expectNoAxeViolationsInBothThemes(screen.container);
		},
	);
});

describe("the error page in German", () => {
	useLocale("de");

	it("is translated", async () => {
		state.page.status = 404;
		const screen = await render(ErrorPage);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Seite nicht gefunden" }),
			)
			.toBeVisible();
		await expect.element(screen.getByText("Fehler 404")).toBeVisible();
		expect(document.title).toBe("Seite nicht gefunden · Tingbok");
	});
});
