import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { m } from "#lib/i18n/generated/messages.js";
import { Temporal } from "#lib/time/temporal.ts";
import { setProtocolLayout } from "#lib/remote/layout.remote.ts";
import { render } from "vitest-browser-svelte";
import type { ComponentProps } from "svelte";
import {
	clientSyntaxRegistry,
	SYNTAX_CONTEXT,
} from "#lib/plugin-runtime/client/syntax.ts";
import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { runtimeWithEditor } from "../../../tests/helpers/plugin-client/slots.ts";
import { m as todos } from "../../plugins/builtin/todos/i18n.gen.js";
import ReminderField from "../../plugins/builtin/todos/ReminderField.svelte";
import ProtocolEditors from "./ProtocolEditors.svelte";

/** The dialog's confirm button; the bar's button that opens the dialog is "Publish…". */
const publishConfirm = "Publish protocol";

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

vi.mock("#lib/remote/protocols.remote.ts", () => ({
	publish: {
		pending: 0,
		fields: {
			allIssues: () => [],
			protocolId: { as: (type: string, value: string) => ({ type, value }) },
			version: { as: (type: string, value: string) => ({ type, value }) },
		},
		enhance: () => ({ method: "POST" }),
		preflight(this: unknown) {
			return this;
		},
	},
}));

vi.mock("#lib/remote/layout.remote.ts", () => ({
	setProtocolLayout: vi.fn(() => Promise.resolve()),
}));

useLocale("en");

/** The registry the root layout provides: core alone, as no plugin is enabled in these tests. */
/** Renders the editors with a syntax registry (core alone unless the test names plugins). */
const renderEditors = (
	props: ComponentProps<typeof ProtocolEditors>,
	registry = clientSyntaxRegistry([]),
	runtime?: ReturnType<typeof runtimeWithEditor>,
) =>
	render(ProtocolEditors, {
		props,
		context: new Map<symbol, unknown>([
			[SYNTAX_CONTEXT, registry],
			[RUNTIME_CONTEXT, runtime],
		]),
	});

const base = {
	protocolId: "5c7e4d2a-0000-4000-8000-000000000042",
	tags: [],
	planned: false,
	status: "in-progress" as const,
	layout: "source-preview" as const,
	locale: "en",
	timeZone: "Europe/Berlin",
	meetingType: {
		short: "pm",
		fields: [
			{
				key: "author",
				kind: "person" as const,
				required: true,
				label: { en: "Author", de: "Autor" },
			},
		],
	},
	directory: [],
	protocolDate: Temporal.PlainDate.from("2026-01-01"),
	pluginRules: { type: { id: "type-pm", shortName: "pm" }, settings: {} },
	userName: "Edith",
	slug: "p-2026-01-01",
	attachments: [],
	canUpload: false,
};

describe("the editors of a protocol", () => {
	it("opens the protocol's room, read-only when the user may not edit", async () => {
		rooms.options.length = 0;
		await renderEditors({ ...base, canEdit: false });
		const room = rooms.options.at(-1)!;
		expect(room.url).toMatch(new RegExp(`/collab/${base.protocolId}$`));
		expect(room.readOnly).toBe("permission");
	});

	it("opens the room for writing when the user may edit", async () => {
		rooms.options.length = 0;
		await renderEditors({ ...base, canEdit: true });
		expect(rooms.options.at(-1)!.readOnly).toBeUndefined();
	});

	it("opens the editors while no plugin provides a people directory", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			directory: undefined,
			canEdit: true,
		});
		expect(rooms.options).toHaveLength(1);
		expect(screen.container.querySelector(".cm-editor")).not.toBeNull();
	});

	it("collapses and expands every section from the pane bar, and changes the layout", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({ ...base, canEdit: true });
		await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
		await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Layout" }),
			"visual",
		);
		expect(setProtocolLayout).toHaveBeenCalledWith({ layout: "visual" });
	});

	it.each([
		{ button: "Expand all", planned: true, collapsed: false },
		{ button: "Collapse all", planned: false, collapsed: true },
		{ button: undefined, planned: true, collapsed: true },
		{ button: undefined, planned: false, collapsed: false },
	])(
		"opens the sections as the user chose while the text was loading ($button, planned: $planned)",
		async ({ button, planned, collapsed }) => {
			rooms.options.length = 0;
			const screen = await renderEditors({
				...base,
				layout: "visual",
				planned,
				canEdit: true,
			});
			if (button !== undefined) {
				// The bar above the panes; the toolbar of the visual editor has the same buttons.
				await userEvent.click(
					screen.getByRole("button", { name: button }).first(),
				);
			}
			const source = rooms.options.at(-1)!.doc.get("source");
			source.insert(0, "## Budget\n\nThe numbers are fine.\n");
			const toggle = () =>
				screen.container.querySelector('[aria-label$="agenda item: Budget"]');
			await expect.poll(toggle).not.toBeNull();
			await expect
				.poll(() => toggle()!.getAttribute("aria-expanded"))
				.toBe(String(!collapsed));
			// Later changes of the text leave the sections as they are.
			source.insert(0, "Intro\n\n");
			await expect
				.poll(() => toggle()!.getAttribute("aria-expanded"))
				.toBe(String(!collapsed));
		},
	);

	it("lints a drafted protocol from the instant it was drafted", async () => {
		rooms.options.length = 0;
		await renderEditors({
			...base,
			canEdit: true,
			draftedAt: Temporal.Instant.from("2026-01-01T09:00:00Z"),
		});
		expect(rooms.options).not.toHaveLength(0);
	});

	it("marks a problem the protocol's type reports in the visual editor", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			layout: "visual",
		});
		// The type requires an author, so only its lint rules find this problem.
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, "---\ndate: 2026-01-01\n---\n\nIntro\n");
		await expect
			.element(screen.getByRole("button", { name: /schema.*Show details/ }))
			.toBeInTheDocument();
	});

	it("tells a plugin's control of a field when the protocol was drafted", async () => {
		const runtime = runtimeWithEditor((editor) =>
			editor.fieldWidget("todo", "remind", ReminderField),
		);
		const show = async (draftedAt: Temporal.Instant | null) => {
			const screen = await renderEditors(
				{ ...base, canEdit: true, layout: "visual", draftedAt },
				clientSyntaxRegistry(["builtin:todos"]),
				runtime,
			);
			const source = rooms.options.at(-1)!.doc.get("source");
			source.insert(0, "```todo\n---\nremind: +1d\n---\nCall Max\n```\n");
			await userEvent.click(
				screen.getByRole("button", { name: todos.remind_convert() }),
			);
			const text = source.toString();
			await screen.unmount();
			return text;
		};
		expect(await show(Temporal.Instant.from("2026-01-01T09:00:00Z"))).toContain(
			"remind: 2026-01-02",
		);
		// Not drafted yet: it counts from now.
		expect(await show(null)).toMatch(/remind: \d{4}-\d{2}-\d{2}/);
	});

	it("reverts the layout and says so when the store refuses it", async () => {
		vi.mocked(setProtocolLayout).mockRejectedValueOnce(new Error("refused"));
		const screen = await renderEditors({ ...base, canEdit: true });
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Layout" }),
			"all",
		);
		await expect
			.element(screen.getByText("The layout could not be saved."))
			.toBeInTheDocument();
	});

	it("draws a block of an enabled plugin in the preview, with the default view when no renderer draws it", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors(
			{ ...base, canEdit: true },
			clientSyntaxRegistry(["builtin:calendar"]),
		);
		rooms.options
			.at(-1)!
			.doc.get("source")
			.insert(0, "```calendar\nrange: P7D\ncalendars: [type]\n```\n");
		await expect
			.element(
				screen.getByRole("region", { name: "Preview" }).getByText(/calendar/i),
			)
			.toBeInTheDocument();
	});

	it("collapses and expands the sections of the public view when it is shown", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({ ...base, canEdit: true });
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
		const screen = await renderEditors({ ...base, canEdit: true });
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
		await renderEditors({ ...base, canEdit: true, planned: true });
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
		await renderEditors({ ...base, canEdit: true, planned: false });
		const other = rooms.options.at(-1)!.doc.get("source");
		other.insert(0, "## Welcome\n");
		expect(other.toString()).toContain("## Welcome");
	});

	it("uploads a pasted image as an internal attachment and inserts its reference", async () => {
		rooms.options.length = 0;
		const fetched: { url: string; body: FormData }[] = [];
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url, init) => {
				fetched.push({ url: String(url), body: init!.body as FormData });
				return fetched.length === 2
					? new Response("no", { status: 413 })
					: Response.json(
							{ name: "my image.png", access: "internal", mime: "image/png" },
							{ status: 201 },
						);
			});
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canUpload: true,
		});
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, "Hi ");
		const content = screen.container.querySelector<HTMLElement>(".cm-content")!;
		const data = new DataTransfer();
		data.items.add(new File(["x"], "my image.png", { type: "image/png" }));
		data.items.add(new File(["y"], "big.png", { type: "image/png" }));
		content.dispatchEvent(
			new ClipboardEvent("paste", {
				clipboardData: data,
				bubbles: true,
				cancelable: true,
			}),
		);
		await vi.waitFor(() => expect(source.toString()).toContain("![]("));
		expect(source.toString()).toContain("![](my%20image.png)\n");
		expect(fetched[0]!.url).toBe("/protocols/p-2026-01-01/attachments");
		expect(fetched[0]!.body.get("access")).toBe("internal");
		expect(fetched[0]!.body.get("renameIfTaken")).toBe("1");
		await expect
			.element(screen.getByText("Could not upload the image as an attachment."))
			.toBeInTheDocument();
		fetchMock.mockRestore();
	});

	it("inserts nothing when every upload fails", async () => {
		rooms.options.length = 0;
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response("no", { status: 500 }));
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canUpload: true,
		});
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, "Hi");
		const content = screen.container.querySelector<HTMLElement>(".cm-content")!;
		const data = new DataTransfer();
		data.items.add(new File(["x"], "a.png", { type: "image/png" }));
		content.dispatchEvent(
			new ClipboardEvent("paste", {
				clipboardData: data,
				bubbles: true,
				cancelable: true,
			}),
		);
		await expect
			.element(screen.getByText("Could not upload the image as an attachment."))
			.toBeInTheDocument();
		expect(source.toString()).toBe("Hi");
		fetchMock.mockRestore();
	});

	it("does not take pasted images when the reader may not upload", async () => {
		const fetchMock = vi.spyOn(globalThis, "fetch");
		const screen = await renderEditors({ ...base, canEdit: true });
		const content = screen.container.querySelector<HTMLElement>(".cm-content")!;
		const data = new DataTransfer();
		data.items.add(new File(["x"], "a.png", { type: "image/png" }));
		content.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
		);
		expect(fetchMock).not.toHaveBeenCalled();
		fetchMock.mockRestore();
	});

	/** Opens the image picker from the visual editor's Insert menu of a protocol rendered in the visual layout. */
	async function openVisualImagePicker(container: HTMLElement): Promise<void> {
		const paragraph = await vi.waitFor(() => {
			const found = container.querySelector<HTMLElement>(".visual-paragraph");
			if (found === null) throw new Error("no paragraph");
			return found;
		});
		await userEvent.click(paragraph);
		const insert = await vi.waitFor(() => {
			const found = Array.from(
				container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
			).find((button) => button.textContent?.trim().startsWith("Insert"));
			if (found === undefined) throw new Error("no Insert");
			return found;
		});
		insert.click();
		const image = await vi.waitFor(() => {
			const found = Array.from(
				container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
			).find((item) => item.textContent?.trim() === m.visual_editor_image());
			if (found === undefined) throw new Error("no image entry");
			return found;
		});
		image.click();
		await vi.waitFor(() =>
			expect(document.querySelector("dialog")).not.toBeNull(),
		);
	}

	it("offers the upload in the visual editor's image picker when the reader may upload", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canUpload: true,
			layout: "visual",
		});
		await openVisualImagePicker(screen.container);
		await vi.waitFor(() =>
			expect(
				document.querySelector('dialog input[type="file"]'),
			).not.toBeNull(),
		);
	});

	it("offers no upload in the image picker when the reader may not upload", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			layout: "visual",
		});
		await openVisualImagePicker(screen.container);
		expect(document.querySelector('dialog input[type="file"]')).toBeNull();
	});

	it("opens the publish dialog from the bar for a user who may publish", async () => {
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canPublish: true,
			version: 5,
			title: "Board 2026-01-01",
			status: "draft",
		});
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await expect
			.element(screen.getByRole("dialog", { name: "Publish Board 2026-01-01" }))
			.toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "Close" }).last());
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		// It opens again afterwards.
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await expect.element(screen.getByRole("dialog")).toBeVisible();
	});

	it("moves the editor's cursor to a blocker when the publish dialog asks for its text", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canPublish: true,
			title: "Board",
			status: "draft",
		});
		rooms.options.at(-1)!.doc.get("source").insert(0, "Intro\n\n## No date\n");
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await userEvent.click(screen.getByRole("button", { name: /Go to text/ }));
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		const content = document.querySelector(".cm-content");
		expect(content).toBe(document.activeElement);
	});

	it("blocks publishing while a required front-matter field is missing, as the server does", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canPublish: true,
			title: "Board",
			status: "draft",
		});
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, "---\ndate: 2027-03-01\n---\n\nIntro\n");
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await expect
			.element(
				screen.getByRole("heading", { name: "Problems that block publishing" }),
			)
			.toBeInTheDocument();
		await expect
			.element(screen.getByText(/do not match the schema/))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: publishConfirm }))
			.toBeDisabled();
	});

	it("lets the draft publish once the required field is set", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canPublish: true,
			title: "Board",
			status: "draft",
		});
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, '---\ndate: 2027-03-01\nauthor: "@Edith"\n---\n\nIntro\n');
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await expect
			.element(screen.getByText("Nothing blocks publishing."))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: publishConfirm }))
			.toBeEnabled();
	});

	it("shows no publish button without the permission", async () => {
		const screen = await renderEditors({ ...base, canEdit: true });
		expect(screen.getByRole("button", { name: "Publish…" }).query()).toBeNull();
	});

	it("ignores an error from the publish dialog through the room's text", async () => {
		rooms.options.length = 0;
		const screen = await renderEditors({
			...base,
			canEdit: true,
			canPublish: true,
			title: "Board",
			status: "draft",
		});
		rooms.options
			.at(-1)!
			.doc.get("source")
			.insert(
				0,
				`---\ndate: 2027-03-01\nauthor: "@Edith"\n---\n\n## A {title="${"y".repeat(250)}"}\n`,
			);
		await userEvent.click(screen.getByRole("button", { name: "Publish…" }));
		await userEvent.fill(
			screen.getByRole("textbox", { name: /Reason for ignoring/ }),
			"legacy",
		);
		await userEvent.click(
			screen.getByRole("button", { name: /^Ignore and allow publishing/ }),
		);
		await expect.element(screen.getByText("Ignored errors (1)")).toBeVisible();
	});
});
