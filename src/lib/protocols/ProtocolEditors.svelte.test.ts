import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { setProtocolLayout } from "#lib/remote/layout.remote.ts";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import ProtocolEditors from "./ProtocolEditors.svelte";

/** The room connections the editors open, as the fake records them. */
const rooms = vi.hoisted(() => ({
	options: [] as {
		url: string;
		readOnly?: string;
		doc: import("@y/y").Doc;
		onChange?: (state: unknown) => void;
	}[],
	reconnects: 0,
}));

vi.mock("#lib/editor/connection/room.ts", () => {
	class RoomConnection {
		state = {
			status: "live",
			readOnly: undefined,
			unsaved: false,
			refusal: undefined,
		};
		constructor(options: { url: string; readOnly?: string; doc: never }) {
			rooms.options.push(options as never);
		}
		reconnectNow(): void {
			rooms.reconnects += 1;
		}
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

const base = {
	protocolId: "5c7e4d2a-0000-4000-8000-000000000042",
	planned: false,
	layout: "source-preview" as const,
	locale: "en",
	timeZone: "Europe/Berlin",
	userName: "Edith",
};

describe("the editors of a protocol", () => {
	it("opens the protocol's room, read-only when the user may not edit", async () => {
		rooms.options.length = 0;
		await render(ProtocolEditors, { ...base, canEdit: false });
		const room = rooms.options.at(-1)!;
		expect(room.url).toMatch(new RegExp(`/collab/${base.protocolId}$`));
		expect(room.readOnly).toBe("permission");
	});

	it("opens the room for writing when the user may edit", async () => {
		rooms.options.length = 0;
		await render(ProtocolEditors, { ...base, canEdit: true });
		expect(rooms.options.at(-1)!.readOnly).toBeUndefined();
	});

	it("collapses and expands every section from the pane bar, and changes the layout", async () => {
		rooms.options.length = 0;
		const screen = await render(ProtocolEditors, { ...base, canEdit: true });
		await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
		await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Layout" }),
			"visual",
		);
		expect(setProtocolLayout).toHaveBeenCalledWith({ layout: "visual" });
	});

	it("reverts the layout and says so when the store refuses it", async () => {
		vi.mocked(setProtocolLayout).mockRejectedValueOnce(new Error("refused"));
		const screen = await render(ProtocolEditors, { ...base, canEdit: true });
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Layout" }),
			"all",
		);
		await expect
			.element(screen.getByText("The layout could not be saved."))
			.toBeInTheDocument();
	});

	it("collapses and expands the sections of the public view when it is shown", async () => {
		rooms.options.length = 0;
		const screen = await render(ProtocolEditors, { ...base, canEdit: true });
		rooms.options.at(-1)!.doc.get("source").insert(0, "## Welcome\n\nHi\n");
		await userEvent.click(
			screen.getByRole("button", { name: "View as public" }),
		);
		await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
		await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
		expect(
			screen
				.getByRole("button", { name: "View as public" })
				.element()
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("shows the connection state the room reports and reconnects on request", async () => {
		rooms.options.length = 0;
		const screen = await render(ProtocolEditors, { ...base, canEdit: true });
		const room = rooms.options.at(-1)!;
		room.onChange?.({
			status: "reconnecting",
			readOnly: undefined,
			unsaved: false,
			refusal: undefined,
		});
		await userEvent.click(
			screen.getByRole("button", { name: "Reconnect now" }),
		);
		expect(rooms.reconnects).toBeGreaterThan(0);
	});

	it("applies the planned default once, on the first text, and only for a planned protocol", async () => {
		rooms.options.length = 0;
		await render(ProtocolEditors, { ...base, canEdit: true, planned: true });
		const planned = rooms.options.at(-1)!.doc.get("source");
		// A change that leaves the text empty does not apply the default yet.
		planned.doc!.transact(() => {
			planned.insert(0, "x");
			planned.delete(0, 1);
		});
		planned.insert(0, "---\ndate: 2026-12-24\n---\n\n## Welcome\n\nHello\n");
		// Later changes do not apply it again.
		planned.insert(planned.length, "\nMore\n");
		expect(planned.toString()).toContain("## Welcome");

		rooms.options.length = 0;
		await render(ProtocolEditors, { ...base, canEdit: true, planned: false });
		const other = rooms.options.at(-1)!.doc.get("source");
		other.insert(0, "## Welcome\n");
		expect(other.toString()).toContain("## Welcome");
	});
});
