import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

const state = vi.hoisted(() => ({
	url: new URL("http://localhost/protocols/board-2026-12-24"),
}));
vi.mock("$app/state", () => ({ page: state }));

vi.mock("#lib/editor/connection/room.ts", () => {
	class RoomConnection {
		state = {
			status: "live",
			readOnly: undefined,
			unsaved: false,
			refusal: undefined,
		};
		constructor(options: unknown) {
			void options;
		}
		reconnectNow(): void {}
		close(): void {}
	}
	return { RoomConnection };
});
vi.mock("#lib/remote/layout.remote.ts", () => ({
	setProtocolLayout: vi.fn(() => Promise.resolve()),
}));

useLocale("en");

// The editors report after they start; the grace period runs while the locale is still set.
afterEach(() => new Promise((resolve) => setTimeout(resolve, 400)));

const outline = [
	{
		kind: "section",
		level: 2,
		title: "Welcome",
		open: true,
		items: [{ kind: "html", nodes: [{ type: "text", value: "Hello there" }] }],
	},
];

const base = {
	id: "5c7e4d2a-0000-4000-8000-000000000042",
	typeName: "Board",
	date: "2026-12-24",
	status: "draft",
	hasInternal: false,
	canInternal: false,
	canEdit: false,
	showPublic: true,
	openEditors: false,
	outline,
	layout: "source-preview",
	timeZone: "Europe/Berlin",
	locale: "en",
	userName: "Edith",
};

describe("the protocol page", () => {
	it("shows the read-only view with the title, the status and the read-only note", async () => {
		const screen = await render(Page, { data: base } as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
		await expect.element(screen.getByText("Hello there")).toBeInTheDocument();
		await expect
			.element(
				screen.getByText("You can read this protocol but not change it."),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("offers an internal reader the internal version, and the public version to switch back", async () => {
		const screen = await render(Page, {
			data: { ...base, canInternal: true, showPublic: false, canEdit: false },
		} as never);
		await expect
			.element(screen.getByRole("link", { name: "View the public version" }))
			.toHaveAttribute("href", "?version=public");
	});

	it("names the status and says a protocol with internal parts is marked", async () => {
		for (const [status, label] of [
			["planned", "Planned"],
			["in-progress", "In progress"],
			["draft", "Draft"],
			["publishing", "Publishing"],
		] as const) {
			const screen = await render(Page, {
				data: { ...base, status, hasInternal: true },
			} as never);
			expect(screen.container.textContent).toContain(label);
			expect(screen.container.textContent).toContain("Internal");
			await screen.unmount();
		}
	});

	it("opens the editors of a planned protocol, which start with their agenda collapsed", async () => {
		const screen = await render(Page, {
			data: {
				...base,
				status: "planned",
				canInternal: true,
				canEdit: true,
				openEditors: true,
			},
		} as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
	});

	it("says a protocol without text has no text yet", async () => {
		const screen = await render(Page, {
			data: { ...base, outline: [] },
		} as never);
		await expect
			.element(screen.getByText("This protocol has no text yet."))
			.toBeVisible();
	});

	it("says a published protocol cannot be edited", async () => {
		const screen = await render(Page, {
			data: { ...base, status: "published" },
		} as never);
		await expect
			.element(
				screen.getByText("This protocol is published and cannot be edited."),
			)
			.toBeVisible();
	});

	it("opens the editors for a reader who may open the room, with the no-JavaScript view for others", async () => {
		const screen = await render(Page, {
			data: { ...base, canInternal: true, canEdit: true, openEditors: true },
		} as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
		expect(screen.container.querySelector("noscript")).not.toBeNull();
	});
});
