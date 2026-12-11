import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import "../../../app.css";
import PaneBar from "./PaneBar.svelte";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

function handlers() {
	return {
		onLayout: vi.fn(),
		onPublicView: vi.fn(),
		onCollapseAll: vi.fn(),
		onExpandAll: vi.fn(),
	};
}

describe("PaneBar", () => {
	it("lists the five layouts and selects the current one", async () => {
		const screen = await render(PaneBar, {
			layout: "source-preview",
			publicView: false,
			...handlers(),
		});
		const select = screen
			.getByLabelText("Layout")
			.element() as HTMLSelectElement;
		expect(
			[...select.options].map((option) => option.textContent?.trim()),
		).toEqual([
			"Visual editor only",
			"Source editor only",
			"Source editor and preview",
			"Visual and source editors",
			"All three panes",
		]);
		expect(select.value).toBe("source-preview");
	});

	it("reports the chosen layout, and only one of the five", async () => {
		const callbacks = handlers();
		const screen = await render(PaneBar, {
			layout: "source",
			publicView: false,
			...callbacks,
		});
		await screen.getByLabelText("Layout").selectOptions("all");
		expect(callbacks.onLayout).toHaveBeenCalledWith("all");
	});

	it("ignores a value that is not one of the five layouts", async () => {
		const callbacks = handlers();
		const screen = await render(PaneBar, {
			layout: "source",
			publicView: false,
			...callbacks,
		});
		const select = screen
			.getByLabelText("Layout")
			.element() as HTMLSelectElement;
		const stray = document.createElement("option");
		stray.value = "preview";
		select.append(stray);
		select.value = "preview";
		select.dispatchEvent(new Event("change"));
		expect(callbacks.onLayout).not.toHaveBeenCalled();
	});

	it("toggles View as public, with its state exposed as aria-pressed", async () => {
		const callbacks = handlers();
		const screen = await render(PaneBar, {
			layout: "source",
			publicView: false,
			...callbacks,
		});
		const button = screen.getByRole("button", { name: "View as public" });
		await expect.element(button).toHaveAttribute("aria-pressed", "false");
		await button.click();
		expect(callbacks.onPublicView).toHaveBeenCalledWith(true);
	});

	it("collapses and expands every heading", async () => {
		const callbacks = handlers();
		const screen = await render(PaneBar, {
			layout: "source",
			publicView: true,
			...callbacks,
		});
		await screen.getByRole("button", { name: "Collapse all" }).click();
		await screen.getByRole("button", { name: "Expand all" }).click();
		expect(callbacks.onCollapseAll).toHaveBeenCalledTimes(1);
		expect(callbacks.onExpandAll).toHaveBeenCalledTimes(1);
	});

	it("has no accessibility violations in either theme", async () => {
		const screen = await render(PaneBar, {
			layout: "all",
			publicView: true,
			...handlers(),
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("has no violations in a single render", async () => {
		const screen = await render(PaneBar, {
			layout: "visual",
			publicView: false,
			...handlers(),
		});
		await expectNoAxeViolations(screen.container);
	});

	it("stays usable by keyboard: the select takes focus with Tab", async () => {
		await render(PaneBar, {
			layout: "visual",
			publicView: false,
			...handlers(),
		});
		await userEvent.tab();
		expect(document.activeElement?.tagName).toBe("SELECT");
	});
});
