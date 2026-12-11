import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createSourceEditor, imageFilesOf } from "./editor.ts";

useLocale("en");

const registry = createSyntaxRegistry([]);
const image = () => new File(["x"], "a.png", { type: "image/png" });
const other = () => new File(["x"], "a.txt", { type: "text/plain" });

function transfer(files: File[]): DataTransfer {
	const data = new DataTransfer();
	for (const file of files) data.items.add(file);
	return data;
}

function mount(
	onImageFiles?: (files: File[]) => Promise<string | undefined>,
	readOnly = false,
) {
	const parent = document.createElement("div");
	document.body.append(parent);
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, "Hello");
	const editor = createSourceEditor({
		parent,
		ytext,
		awareness: new Awareness(doc),
		registry,
		lint: {
			registry,
			context: {
				locale: "en",
				timeZone: "UTC",
				directory: [],
				attendees: [],
				earlierOccurrences: [],
				attachments: [],
			},
		},
		label: "Source",
		user: { name: "Anna", color: "#2563eb" },
		announce: () => {},
		onImageFiles,
		readOnly,
	});
	return { editor, ytext, parent };
}

describe("images pasted or dropped into the source editor", () => {
	it("picks the image files of a transfer", () => {
		expect(imageFilesOf(null)).toEqual([]);
		expect(imageFilesOf(transfer([other(), image()]))).toHaveLength(1);
	});

	it("inserts the Markdown that the upload answers at the cursor", async () => {
		const upload = vi.fn(async () => "![](a.png)\n");
		const { editor, ytext } = mount(upload);
		editor.view.dispatch({ selection: { anchor: 5 } });
		const event = new ClipboardEvent("paste", {
			clipboardData: transfer([image()]),
			cancelable: true,
			bubbles: true,
		});
		editor.view.contentDOM.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(ytext.toString()).toBe("Hello![](a.png)\n"));
		expect(upload).toHaveBeenCalledOnce();
		editor.destroy();
	});

	it("inserts at the drop position, and nothing when the upload fails", async () => {
		const upload = vi
			.fn<(files: File[]) => Promise<string | undefined>>()
			.mockResolvedValueOnce("![](b.png)\n")
			.mockResolvedValueOnce(undefined);
		const { editor, ytext } = mount(upload);
		const drop = () =>
			new DragEvent("drop", {
				dataTransfer: transfer([image()]),
				cancelable: true,
				bubbles: true,
				clientX: 0,
				clientY: 0,
			});
		editor.view.contentDOM.dispatchEvent(drop());
		await vi.waitFor(() => expect(ytext.toString()).toContain("![](b.png)"));
		const before = ytext.toString();
		editor.view.contentDOM.dispatchEvent(drop());
		await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
		expect(ytext.toString()).toBe(before);
		editor.destroy();
	});

	it("inserts at the nearest position when the drop is outside the text", async () => {
		const upload = vi.fn(async () => "![](c.png)\n");
		const { editor, ytext } = mount(upload);
		editor.view.contentDOM.dispatchEvent(
			new DragEvent("drop", {
				dataTransfer: transfer([image()]),
				cancelable: true,
				bubbles: true,
				clientX: -5000,
				clientY: -5000,
			}),
		);
		await vi.waitFor(() => expect(ytext.toString()).toContain("![](c.png)"));
		editor.destroy();
	});

	it("leaves other pastes and drops, and read-only editors, alone", () => {
		const upload = vi.fn(async () => "x");
		const { editor } = mount(upload);
		const text = new ClipboardEvent("paste", {
			clipboardData: transfer([other()]),
			cancelable: true,
			bubbles: true,
		});
		editor.view.contentDOM.dispatchEvent(text);
		expect(upload).not.toHaveBeenCalled();
		editor.destroy();
		const readOnly = mount(upload, true);
		const paste = new ClipboardEvent("paste", {
			clipboardData: transfer([image()]),
			cancelable: true,
			bubbles: true,
		});
		readOnly.editor.view.contentDOM.dispatchEvent(paste);
		expect(upload).not.toHaveBeenCalled();
		readOnly.editor.destroy();
	});

	it("does nothing special without an upload function", () => {
		const { editor, ytext } = mount();
		const paste = new ClipboardEvent("paste", {
			clipboardData: transfer([image()]),
			cancelable: true,
			bubbles: true,
		});
		editor.view.contentDOM.dispatchEvent(paste);
		expect(ytext.toString()).toBe("Hello");
		editor.destroy();
	});
});
