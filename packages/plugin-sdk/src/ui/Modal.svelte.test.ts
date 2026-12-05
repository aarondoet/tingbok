import { createRawSnippet } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Drawer from "./Drawer.svelte";
import Example from "./Modal.example.svelte";
import Modal from "./Modal.svelte";

useLocale("en");

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<p>${value}</p>` }));

describe("Modal", () => {
	it("opens as a named modal dialog, accessible in both themes", async () => {
		const screen = await render(Example);
		const opener = screen.getByRole("button", { name: "Edit meeting" });
		await opener.click();
		const dialog = screen.getByRole("dialog", { name: "Edit meeting" });
		await expect.element(dialog).toBeVisible();
		expect(dialog.element().matches(":modal")).toBe(true);
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("keeps the focus inside, closes on Escape and gives the focus back", async () => {
		const screen = await render(Example);
		const opener = screen.getByRole("button", { name: "Edit meeting" });
		await userEvent.click(opener);
		const dialog = screen
			.getByRole("dialog", { name: "Edit meeting" })
			.element();
		expect(dialog.contains(document.activeElement)).toBe(true);
		for (let i = 0; i < 4; i++) {
			await userEvent.tab();
			expect(
				dialog.contains(document.activeElement) ||
					document.activeElement === document.body,
			).toBe(true);
		}
		// The page behind the modal is inert: it cannot take the focus.
		const behind = screen
			.getByRole("button", { name: "Menu", includeHidden: true })
			.element() as HTMLElement;
		behind.focus();
		expect(document.activeElement).not.toBe(behind);
		await userEvent.keyboard("{Escape}");
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		expect(document.activeElement).toBe(opener.element());
	});

	it("closes with the close button and its own actions", async () => {
		const screen = await render(Example);
		await screen.getByRole("button", { name: "Edit meeting" }).click();
		await screen.getByRole("button", { name: "Close" }).click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Edit meeting" }).click();
		await screen.getByRole("button", { name: "Save" }).click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("closes on a click on the backdrop, but not on one that starts inside", async () => {
		const onclose = vi.fn();
		const screen = await render(Modal, {
			open: true,
			title: "Notice",
			onclose,
			children: text("Hello"),
		});
		const dialog = screen.getByRole("dialog").element() as HTMLDialogElement;
		const press = (
			down: [number, number],
			up: [number, number],
			target: Element = dialog,
		) => {
			target.dispatchEvent(
				new PointerEvent("pointerdown", {
					bubbles: true,
					clientX: down[0],
					clientY: down[1],
				}),
			);
			target.dispatchEvent(
				new MouseEvent("click", {
					bubbles: true,
					clientX: up[0],
					clientY: up[1],
				}),
			);
		};
		const box = dialog.getBoundingClientRect();
		const inside: [number, number] = [box.left + 2, box.top + 2];
		// The dialog's own padding, a press dragged out of it, and the content keep it open.
		press(inside, inside);
		press(inside, [0, 0]);
		press([0, 0], [0, 0], dialog.querySelector("p")!);
		expect(dialog.open).toBe(true);
		// A press and release on the backdrop, on any side, closes it.
		const sides: [number, number][] = [
			[box.left - 5, box.top + 5],
			[box.right + 5, box.top + 5],
			[box.left + 5, box.top - 5],
			[box.left + 5, box.bottom + 5],
		];
		for (const [index, point] of sides.entries()) {
			await screen.rerender({ open: true });
			await expect.element(screen.getByRole("dialog")).toBeVisible();
			press(point, point);
			await expect.poll(() => onclose.mock.calls.length).toBe(index + 1);
			expect(dialog.open).toBe(false);
		}
	});

	it("calls onclose and leaves out an empty footer", async () => {
		const onclose = vi.fn();
		const screen = await render(Modal, {
			open: true,
			title: "Notice",
			class: "w-40",
			onclose,
			children: text("Hello"),
		});
		const dialog = screen.getByRole("dialog", { name: "Notice" }).element();
		expect(dialog.querySelector("footer")).toBeNull();
		expect(dialog.className).toContain("w-40");
		await userEvent.keyboard("{Escape}");
		expect(onclose).toHaveBeenCalledOnce();
	});

	it("does not open again while open, and closes when open is set to false", async () => {
		const screen = await render(Modal, {
			open: true,
			title: "Notice",
			children: text("Hello"),
		});
		await screen.rerender({ open: true });
		await expect.element(screen.getByRole("dialog")).toBeVisible();
		await screen.rerender({ open: false });
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("has a compact close button for the mouse and a large one for touch", async () => {
		const screen = await render(Modal, {
			open: true,
			title: "Notice",
			children: text("Hello"),
		});
		const close = screen.getByRole("button", { name: "Close" }).element();
		await forEachPointer(async (mode) => {
			expect(close.getBoundingClientRect().height).toBe(
				mode === "coarse" ? 44 : 24,
			);
		});
	});

	it("leaves the focus alone when the element that had it is gone", async () => {
		const screen = await render(Example);
		const opener = screen.getByRole("button", { name: "Edit meeting" });
		await opener.click();
		opener.element().remove();
		await userEvent.keyboard("{Escape}");
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		expect(document.activeElement).toBe(document.body);
	});
});

describe("Drawer", () => {
	it("slides in from the start or the end, as a modal dialog", async () => {
		const screen = await render(Example);
		await screen.getByRole("button", { name: "Menu" }).click();
		const start = screen.getByRole("dialog", { name: "Menu" }).element();
		expect(start.getBoundingClientRect().left).toBe(0);
		expect(start.matches(":modal")).toBe(true);
		await expectNoAxeViolationsInBothThemes(document.body);
		await userEvent.keyboard("{Escape}");
		await screen.getByRole("button", { name: "Details" }).click();
		const end = screen.getByRole("dialog", { name: "Details" }).element();
		expect(Math.round(end.getBoundingClientRect().right)).toBe(
			document.documentElement.clientWidth,
		);
		await userEvent.keyboard("{Escape}");
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("passes its class and onclose on", async () => {
		const onclose = vi.fn();
		const screen = await render(Drawer, {
			open: true,
			title: "Panel",
			class: "w-60",
			onclose,
			children: text("Body"),
		});
		expect(screen.getByRole("dialog").element().className).toContain("w-60");
		await screen.getByRole("button", { name: "Close" }).click();
		expect(onclose).toHaveBeenCalledOnce();
	});
});
