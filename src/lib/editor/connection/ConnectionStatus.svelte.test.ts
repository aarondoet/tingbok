import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { RoomState } from "./room.ts";
import ConnectionStatus from "./ConnectionStatus.svelte";

useLocale("en");

const live: RoomState = {
	status: "live",
	readOnly: undefined,
	unsaved: false,
	refusal: undefined,
};

/** The live region: the text a screen reader is told. */
const spokenOf = (container: HTMLElement) =>
	container.querySelector('[role="status"]')?.textContent?.trim();

/** The visible text. */
const shownOf = (container: HTMLElement) =>
	container.querySelector(".connection-status-text")?.textContent?.trim();

describe("ConnectionStatus", () => {
	it("shows that the connection is live and saved, and is accessible in both themes", async () => {
		const screen = await render(ConnectionStatus, {
			state: live,
			onReconnect: () => {},
		});
		expect(shownOf(screen.container)).toBe("Connected. All changes are saved.");
		expect(spokenOf(screen.container)).toBe("Connected.");
		expect(screen.container.querySelector("button")).toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
		screen.unmount();
	});

	it("speaks the connection's changes, not each saved change", async () => {
		const screen = await render(ConnectionStatus, {
			state: live,
			onReconnect: () => {},
		});
		await screen.rerender({ state: { ...live, unsaved: true } });
		expect(shownOf(screen.container)).toBe("Connected. Saving your changes…");
		expect(spokenOf(screen.container)).toBe("Connected.");
		await screen.rerender({ state: { ...live, status: "reconnecting" } });
		expect(spokenOf(screen.container)).toBe("Connection lost. Reconnecting…");
		await screen.rerender({
			state: { ...live, status: "reconnecting", unsaved: true },
		});
		expect(shownOf(screen.container)).toBe(
			"Connection lost. Your changes are not saved yet; they are sent when the connection is back.",
		);
		expect(spokenOf(screen.container)).toBe(
			"Connection lost. Your changes are not saved yet; they are sent when the connection is back.",
		);
		await screen.rerender({ state: live });
		expect(spokenOf(screen.container)).toBe("Connected.");
		screen.unmount();
	});

	it("offers a button that retries while a retry waits", async () => {
		const onReconnect = vi.fn();
		const screen = await render(ConnectionStatus, {
			state: { ...live, status: "reconnecting" },
			onReconnect,
		});
		const button = screen.getByRole("button", { name: "Reconnect now" });
		await button.click();
		expect(onReconnect).toHaveBeenCalledTimes(1);
		await expectNoAxeViolationsInBothThemes(screen.container);
		screen.unmount();
	});

	it("retries when the browser comes back online", async () => {
		const onReconnect = vi.fn();
		const screen = await render(ConnectionStatus, { state: live, onReconnect });
		window.dispatchEvent(new Event("online"));
		expect(onReconnect).toHaveBeenCalledTimes(1);
		screen.unmount();
	});

	it("asks before the page is left while changes are not saved", async () => {
		const screen = await render(ConnectionStatus, {
			state: { ...live, unsaved: true },
			onReconnect: () => {},
		});
		const unsaved = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(unsaved);
		expect(unsaved.defaultPrevented).toBe(true);
		screen.unmount();
	});

	it("does not ask before the page is left when everything is saved", async () => {
		const screen = await render(ConnectionStatus, {
			state: live,
			onReconnect: () => {},
		});
		const saved = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(saved);
		expect(saved.defaultPrevented).toBe(false);
		screen.unmount();
	});

	it("says why the text is read-only, and that the access ended", async () => {
		const screen = await render(ConnectionStatus, {
			state: {
				status: "closed",
				readOnly: "access-ended",
				unsaved: true,
				refusal: undefined,
			},
			onReconnect: () => {},
		});
		expect(shownOf(screen.container)).toBe(
			"Your access to this protocol has ended. The text is read-only, and changes that were not saved cannot be saved any more.",
		);
		await rerenderWith(
			screen,
			{ ...live, readOnly: "permission" },
			"Read-only: you can read this protocol but not change it.",
		);
		screen.unmount();
	});

	it("says what a refused change means", async () => {
		const screen = await render(ConnectionStatus, {
			state: { ...live, unsaved: true, refusal: "too-large" },
			onReconnect: () => {},
		});
		expect(shownOf(screen.container)).toBe(
			"Your last change is too large to save. It is still shown here but is not saved.",
		);
		await rerenderWith(
			screen,
			{ ...live, unsaved: true, refusal: "room-full" },
			"The room of this protocol is full, so your last change is not saved. It is still shown here.",
		);
		await rerenderWith(
			screen,
			{ ...live, readOnly: "locked" },
			"Read-only: this protocol is being published or has been published.",
		);
		await rerenderWith(
			screen,
			{ ...live, readOnly: "refused" },
			"Read-only: the server does not accept changes from you.",
		);
		await rerenderWith(
			screen,
			{ ...live, status: "connecting" },
			"Connecting to the protocol…",
		);
		screen.unmount();
	});
});

async function rerenderWith(
	screen: Awaited<ReturnType<typeof render<typeof ConnectionStatus>>>,
	state: RoomState,
	text: string,
): Promise<void> {
	await screen.rerender({ state });
	expect(shownOf(screen.container)).toBe(text);
}
