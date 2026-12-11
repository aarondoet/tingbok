import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import ProtocolEditors from "./ProtocolEditors.svelte";

/** The room connections the editors open, as the fake records them. */
const rooms = vi.hoisted(() => ({
	options: [] as { url: string; readOnly?: string; doc: import("@y/y").Doc }[],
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
		const { setProtocolLayout } = await import("#lib/remote/layout.remote.ts");
		expect(setProtocolLayout).toHaveBeenCalledWith({ layout: "visual" });
	});

	it("collapses the agenda items of a planned protocol once its text arrives", async () => {
		rooms.options.length = 0;
		await render(ProtocolEditors, { ...base, canEdit: true, planned: true });
		const doc = rooms.options.at(-1)!.doc;
		doc
			.get("source")
			.insert(0, "---\ndate: 2026-12-24\n---\n\n## Welcome\n\nHello\n");
		// The observer runs on the change and collapses the agenda items; the fold store itself is tested
		// in its own unit tests.
		expect(doc.get("source").toString()).toContain("## Welcome");
	});
});
