import { randomUUID } from "node:crypto";
import type { Page, WebSocketRoute } from "@playwright/test";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The connection UX (P5-10) in two browsers: Ben's browser loses its connection, keeps typing, and
 * gets its edits back to Anna once the connection is restored. The drop is made in the browser (a
 * routed WebSocket that the test can close and refuse), because the collaboration socket checks its
 * origin and cannot go through a proxy on another port. What the user hears is asserted through the
 * live region. The restart of an instance is tested with real instances in tests/multi-instance.
 */
const FIRST = "http://127.0.0.1:4173";
const SECOND = "http://127.0.0.1:4174";

const source = (page: Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

/** The visible connection text, and the spoken one (the live region with the same connection). */
const shown = (page: Page) => page.locator(".connection-status-text");
const spoken = (page: Page, text: RegExp) =>
	page.getByRole("status").filter({ hasText: text });

/**
 * Routes the page's collaboration socket. `drop()` closes every open socket with a close code that
 * is neither a drain nor an access end, which is what a dropped network looks like to the room; while
 * `online` is false, new sockets are refused the same way.
 */
async function controlNetwork(page: Page) {
	const open: WebSocketRoute[] = [];
	const network = {
		online: true,
		drop() {
			for (const route of open.splice(0)) {
				route.close({ code: 4000, reason: "network" });
			}
		},
	};
	await page.routeWebSocket(/\/collab\//, (route) => {
		if (!network.online) {
			route.close({ code: 4000, reason: "offline" });
			return;
		}
		route.connectToServer();
		open.push(route);
	});
	return network;
}

test("two browsers keep their edits through a dropped connection, and the status says so", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `editors-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/editor?protocol=${id}&name=Anna`);

	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-${suffix}@example.test`,
			groups: [group],
		});
		const network = await controlNetwork(ben);
		await ben.goto(`${SECOND}/test/editor?protocol=${id}&name=Ben`);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");
		await expect(shown(ben)).toHaveText("Connected. All changes are saved.");
		await expect(spoken(ben, /^Connected\.$/)).toHaveCount(1);

		await source(page).click();
		await page.keyboard.type("Hello from Anna");
		await expect(source(ben)).toContainText("Hello from Anna");

		// The connection drops: the room says so, in words, and retries.
		network.online = false;
		network.drop();
		await expect(shown(ben)).toHaveText("Connection lost. Reconnecting…");
		await expect(spoken(ben, /^Connection lost\. Reconnecting…$/)).toHaveCount(
			1,
		);
		await expect(
			ben.getByRole("button", { name: "Reconnect now" }),
		).toBeVisible();

		// Ben keeps typing while offline: the text says the change is not saved yet.
		await source(ben).click();
		await ben.keyboard.press("Control+End");
		await ben.keyboard.type("\nOffline words");
		await expect(shown(ben)).toHaveText(
			"Connection lost. Your changes are not saved yet; they are sent when the connection is back.",
		);
		await expect(
			spoken(ben, /^Connection lost\. Your changes are not saved yet/),
		).toHaveCount(1);
		await expect(source(page)).not.toContainText("Offline words");

		// The connection is restored: Ben reconnects at once and the edits reach Anna.
		// The room retries by itself too: when that retry lands first, the button is gone before the click,
		// and the status is "Connected" all the same. The click only hurries the retry.
		network.online = true;
		await ben
			.getByRole("button", { name: "Reconnect now" })
			.click({ timeout: 2_000 })
			.catch(() => undefined);
		await expect(shown(ben)).toHaveText("Connected. All changes are saved.");
		await expect(spoken(ben, /^Connected\.$/)).toHaveCount(1);
		await expect(source(page)).toContainText("Offline words");

		await expectAccessible();
	} finally {
		await other.close();
	}
});

test("a read-only reader is told so and cannot change the text", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
}) => {
	const group = `editors-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	const { id } = (await created.json()) as { id: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-ro-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/editor?protocol=${id}&name=Anna`);

	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-ro-${suffix}@example.test`,
			groups: [group],
		});
		await ben.goto(
			`${SECOND}/test/editor?protocol=${id}&name=Ben&readonly=permission`,
		);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");
		await expect(shown(ben)).toHaveText(
			"Read-only: you can read this protocol but not change it.",
		);

		await source(ben).click();
		await ben.keyboard.type("refused ");
		await source(page).click();
		await page.keyboard.press("Control+End");
		await page.keyboard.type("\nAnna wrote");
		await expect(source(ben)).toContainText("Anna wrote");
		await expect(source(ben)).not.toContainText("refused");
	} finally {
		await other.close();
	}
});
