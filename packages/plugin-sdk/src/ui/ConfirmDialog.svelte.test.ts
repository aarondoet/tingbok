import { createRawSnippet } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Harness from "../../../../tests/fixtures/ui/ConfirmHarness.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import ConfirmDialog from "./ConfirmDialog.svelte";

useLocale("en");

const body = createRawSnippet(() => ({
	render: () => "<span>It is gone for good.</span>",
}));

async function dialog(props: Record<string, unknown> = {}) {
	const onconfirm = vi.fn();
	const onabort = vi.fn();
	const screen = await render(ConfirmDialog, {
		title: "Delete the protocol “Budget”?",
		confirmLabel: "Delete protocol",
		danger: true,
		onconfirm,
		onabort,
		children: body,
		...props,
	});
	return { screen, onconfirm, onabort };
}

describe("ConfirmDialog", () => {
	it("opens named by its title, with the focus on Cancel, accessible in both themes", async () => {
		const { screen } = await dialog();
		const modal = screen.getByRole("dialog", {
			name: "Delete the protocol “Budget”?",
		});
		await expect.element(modal).toBeVisible();
		expect(modal.element().textContent).toContain("It is gone for good.");
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Cancel" }).element(),
		);
		const confirm = screen.getByRole("button", { name: "Delete protocol" });
		expect(confirm.element().className).toContain("bg-danger-700");
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("never confirms through Cancel, Escape or the close button", async () => {
		for (const close of [
			async (screen: Awaited<ReturnType<typeof dialog>>["screen"]) =>
				screen.getByRole("button", { name: "Cancel" }).click(),
			async () => userEvent.keyboard("{Escape}"),
			async (screen: Awaited<ReturnType<typeof dialog>>["screen"]) =>
				screen.getByRole("button", { name: "Close" }).click(),
		]) {
			const { screen, onconfirm, onabort } = await dialog();
			await close(screen);
			await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
			expect(onconfirm).not.toHaveBeenCalled();
			expect(onabort).toHaveBeenCalledOnce();
			screen.unmount();
		}
	});

	it("confirms once, with the confirm button", async () => {
		const { screen, onconfirm, onabort } = await dialog({ danger: false });
		const confirm = screen.getByRole("button", { name: "Delete protocol" });
		expect(confirm.element().className).toContain("bg-primary-700");
		(confirm.element() as HTMLButtonElement).click();
		(confirm.element() as HTMLButtonElement).click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		expect(onconfirm).toHaveBeenCalledOnce();
		expect(onabort).not.toHaveBeenCalled();
	});

	it("enables the confirm button only once the name is typed", async () => {
		const { screen, onconfirm } = await dialog({ confirmName: "Budget" });
		const confirm = screen.getByRole("button", { name: "Delete protocol" });
		const name = screen.getByRole("textbox", {
			name: "To confirm, type “Budget”.",
		});
		await expect.element(confirm).toBeDisabled();
		await userEvent.type(name, "budget{Enter}");
		await expect.element(confirm).toBeDisabled();
		screen.container.ownerDocument
			.querySelector<HTMLFormElement>("dialog form")!
			.requestSubmit();
		expect(onconfirm).not.toHaveBeenCalled();
		await userEvent.clear(name);
		await userEvent.type(name, "Budget");
		await expect.element(confirm).toBeEnabled();
		await userEvent.keyboard("{Enter}");
		expect(onconfirm).toHaveBeenCalledOnce();
	});

	it("has compact buttons for the mouse and large ones for touch", async () => {
		const { screen } = await dialog();
		const cancel = screen.getByRole("button", { name: "Cancel" }).element();
		await forEachPointer(async (mode) => {
			expect(cancel.getBoundingClientRect().height).toBeGreaterThanOrEqual(
				mode === "coarse" ? 44 : 24,
			);
		});
	});
});

describe("ConfirmDialog with requestConfirmation", () => {
	it("resolves to the choice, with the data", async () => {
		const screen = await render(Harness);
		const log = screen.getByTestId("log");
		await screen.getByRole("button", { name: "Purge todos" }).click();
		const modal = screen.getByRole("dialog", {
			name: "Purge the data of “Todos”?",
		});
		await expect.element(modal).toBeVisible();
		await userEvent.keyboard("{Escape}");
		await expect.element(log).toHaveTextContent("kept");
		await screen.getByRole("button", { name: "Purge todos" }).click();
		await userEvent.type(
			screen.getByRole("textbox", { name: "To confirm, type “Todos”." }),
			"Todos{Enter}",
		);
		await expect.element(log).toHaveTextContent("kept, purged");
		const remove = screen.getByRole("button", { name: "Delete protocol" });
		await remove.click();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect.element(log).toHaveTextContent("kept, purged, kept");
		await remove.click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Delete protocol" })
			.click();
		await expect.element(log).toHaveTextContent("kept, purged, kept, deleted");
	});
});
