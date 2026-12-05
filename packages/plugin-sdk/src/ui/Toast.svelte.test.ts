import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Example from "./Toast.example.svelte";
import { dismiss, TOAST_DURATION, toast, toasts } from "./toast.svelte.ts";
import ToastRegion from "./ToastRegion.svelte";

useLocale("en");
afterEach(() => {
	for (const entry of [...toasts]) dismiss(entry.id);
	vi.useRealTimers();
});

describe("Toast", () => {
	it("announces information politely and errors at once", async () => {
		const region = await render(ToastRegion);
		const screen = await render(Example);
		await expect
			.element(region.getByRole("region", { name: "Notifications" }))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Information" }).click();
		await screen.getByRole("button", { name: "Success" }).click();
		await screen.getByRole("button", { name: "Error" }).click();
		await expect
			.poll(() => region.getByRole("status").element().textContent)
			.toMatch(/moved to room 2\.\s*Protocol saved\./);
		expect(region.getByRole("alert").element().textContent).toContain(
			"The protocol could not be published.",
		);
		await expectNoAxeViolationsInBothThemes(region.container);
	});

	it("closes with its close button", async () => {
		const region = await render(ToastRegion);
		toast("Saved.", "success");
		await region.getByRole("button", { name: "Close" }).click();
		await expect
			.poll(() => region.getByRole("status").element().textContent?.trim())
			.toBe("");
		dismiss(12345);
	});

	it("lets information go after a while, waiting while hovered or focused; errors stay", async () => {
		vi.useFakeTimers();
		const region = await render(ToastRegion);
		toast("Saved.");
		toast("Failed.", "error");
		flushSync();
		const section = region.getByRole("region").element();
		section.dispatchEvent(new PointerEvent("pointerenter"));
		vi.advanceTimersByTime(TOAST_DURATION * 2);
		expect(toasts).toHaveLength(2);
		section.dispatchEvent(new PointerEvent("pointerleave"));
		section.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
		vi.advanceTimersByTime(TOAST_DURATION * 2);
		expect(toasts).toHaveLength(2);
		const inside = section.querySelector("button")!;
		section.dispatchEvent(
			new FocusEvent("focusout", { bubbles: true, relatedTarget: inside }),
		);
		vi.advanceTimersByTime(TOAST_DURATION * 2);
		expect(toasts).toHaveLength(2);
		section.dispatchEvent(
			new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
		);
		vi.advanceTimersByTime(TOAST_DURATION);
		expect(toasts.map((entry) => entry.text)).toEqual(["Failed."]);
	});

	it("has a close button of 28 px for the mouse", async () => {
		const region = await render(ToastRegion);
		toast("Saved.");
		await userEvent.tab();
		const close = region.getByRole("button", { name: "Close" }).element();
		expect(close.getBoundingClientRect().height).toBe(28);
	});
});
