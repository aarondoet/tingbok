import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Pagination.example.svelte";
import Pagination from "./Pagination.svelte";

const href = (page: number) => `?page=${page}`;

describe("Pagination", () => {
	useLocale("en");

	it("links every page shown and marks the current one, accessible in both themes", async () => {
		const screen = await render(Pagination, { page: 10, pages: 20, href });
		const nav = screen.getByRole("navigation", { name: "Pagination" });
		const links = nav.getByRole("link").all();
		expect(
			links.map((link) => [
				link.element().getAttribute("aria-label") ??
					link.element().textContent?.trim(),
				link.element().getAttribute("href"),
			]),
		).toEqual([
			["Previous", "?page=9"],
			["Page 1", "?page=1"],
			["Page 9", "?page=9"],
			["Page 10", "?page=10"],
			["Page 11", "?page=11"],
			["Page 20", "?page=20"],
			["Next", "?page=11"],
		]);
		await expect
			.element(nav.getByRole("link", { name: "Page 10" }))
			.toHaveAttribute("aria-current", "page");
		expect(links[0]!.element().getAttribute("rel")).toBe("prev");
		expect(links[6]!.element().getAttribute("rel")).toBe("next");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("disables Previous on the first page and Next on the last", async () => {
		const screen = await render(Example);
		const first = screen
			.getByRole("navigation", { name: "Pagination" })
			.first();
		await expect
			.element(first.getByRole("link", { name: "Previous" }))
			.not.toBeInTheDocument();
		await expect.element(first.getByText("Previous")).toBeVisible();
		await expect
			.element(first.getByRole("link", { name: "Next" }))
			.toBeVisible();
		const last = await render(Pagination, {
			page: 3,
			pages: 3,
			href,
			class: "mt-1",
		});
		const nav = last.container.querySelector("nav")!;
		expect(
			[...nav.querySelectorAll("a")].map((a) => a.textContent?.trim()),
		).toEqual(["Previous", "1", "2", "3"]);
		expect(nav.className).toContain("mt-1");
		await expect
			.element(screen.getByRole("navigation", { name: "Search results" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("is reachable with the keyboard, links in reading order", async () => {
		const screen = await render(Pagination, { page: 2, pages: 3, href });
		await userEvent.tab();
		expect(document.activeElement?.textContent?.trim()).toBe("Previous");
		await userEvent.tab();
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Page 1");
		expect(screen.container.querySelectorAll("a")).toHaveLength(5);
	});

	it("meets the target size for mouse and touch", async () => {
		const screen = await render(Pagination, { page: 1, pages: 2, href });
		const page = screen.getByRole("link", { name: "Page 1" }).element();
		await forEachPointer(async (mode) => {
			const box = page.getBoundingClientRect();
			const min = mode === "coarse" ? 44 : 24;
			expect(box.height).toBeGreaterThanOrEqual(min);
			expect(box.width).toBeGreaterThanOrEqual(min);
		});
	});
});

describe("Pagination in German", () => {
	useLocale("de");

	it("translates its labels", async () => {
		const screen = await render(Pagination, { page: 2, pages: 3, href });
		await expect
			.element(screen.getByRole("navigation", { name: "Seitennavigation" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Seite 3" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Zurück" }))
			.toBeVisible();
	});
});
