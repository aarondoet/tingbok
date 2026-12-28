import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import type {
	EditorExtensionContext,
	SyntaxContribution,
	UiExtensions,
} from "@tingbok/plugin-sdk";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { LintOptions } from "#lib/syntax/lint.ts";
import EditorTools from "../../../../tests/helpers/plugin-client/EditorTools.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import {
	callOf,
	runtimeWithEditor,
	runtimeWithSlots,
} from "../../../../tests/helpers/plugin-client/slots.ts";
import { cmView } from "@tingbok/plugin-sdk/editor";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { personSource, tagSource } from "./autocomplete.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { AuthorSpan } from "./authorship.ts";
import SourceEditor from "./SourceEditor.svelte";

useLocale("en");

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "resolved"]), "open"),
		assignees: v.optional(v.array(v.string())),
	}),
	abbreviation: { mention: "assignees", form: "taskline" },
};

const registry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
]);

const lint: LintOptions = {
	registry,
	context: {
		locale: "en",
		timeZone: "UTC",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
	},
};

/** A protocol's text and awareness, as the room gives them; the component is rendered on them. */
function room(text = "") {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	if (text !== "") ytext.insert(0, text);
	const awareness = new Awareness(doc);
	return { doc, ytext, awareness };
}

/** The authorship legend (kept in the page, shown only while the authorship is). */
function legendOf(container: HTMLElement): HTMLElement {
	const legend = container.querySelector<HTMLElement>(".source-editor-legend");
	if (legend === null) throw new Error("no legend");
	return legend;
}

/** The editor's text area: the element that takes the keyboard. */
function contentOf(container: HTMLElement): HTMLElement {
	const content = container.querySelector<HTMLElement>(".cm-content");
	if (content === null) throw new Error("no editor content");
	return content;
}

describe("SourceEditor", () => {
	it("is a labelled text area with its tools and a usage hint, and is axe-clean", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await expect
			.element(screen.getByRole("textbox", { name: m.source_editor_label() }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText(m.source_editor_expand_hint()))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /Problems \(0\)/ }))
			.toBeVisible();
		// Without an authorship loader there is no toggle.
		expect(screen.container.querySelector("button[aria-pressed]")).toBeNull();
		await expectNoAxeViolations(screen.container);
	});

	it("moves the cursor to a requested offset when the request changes", async () => {
		const { ytext, awareness } = room("First line\nSecond line\n");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		expect(contentOf(screen.container).textContent).toContain("Second line");
		await screen.rerender({
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			goTo: { offset: 13 },
		});
		await expect.element(contentOf(screen.container)).toHaveFocus();
	});

	it("shows the room's text and sends what is typed into the room", async () => {
		const { ytext, awareness } = room("Existing line\n");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await expect
			.element(screen.getByRole("textbox", { name: m.source_editor_label() }))
			.toHaveTextContent("Existing line");
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("Typed");
		expect(ytext.toString()).toContain("Typed");
		expect(ytext.toString()).toContain("Existing line");
	});

	it("offers the people the caller passes after an @, and not the archived ones", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			completionSources: [
				personSource([{ name: "anna" }, { name: "ben", archived: true }]),
			],
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("Ask @an");
		await vi.waitFor(() =>
			expect(
				document.querySelector(".cm-tooltip-autocomplete")?.textContent,
			).toContain("@anna"),
		);
		expect(
			document.querySelector(".cm-tooltip-autocomplete")?.textContent,
		).not.toContain("@ben");
		// CodeMirror ignores an accept key within its interaction delay (75 ms) of the list opening.
		await new Promise((resolve) => setTimeout(resolve, 200));
		await userEvent.keyboard("{Enter}");
		await vi.waitFor(() => expect(ytext.toString()).toBe("Ask @anna"));
	});

	it("completes a #tag from the tags of the protocols, and not inside a word", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			completionSources: [tagSource(["budget", "agenda-items"])],
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("See #bud");
		// The list opens at the "#" with every tag and is filtered as the word grows.
		await vi.waitFor(() => {
			const list = document.querySelector(
				".cm-tooltip-autocomplete",
			)?.textContent;
			expect(list).toContain("#budget");
			expect(list).not.toContain("#agenda-items");
		});
		// CodeMirror ignores an accept key within its interaction delay (75 ms) of the list opening.
		await new Promise((resolve) => setTimeout(resolve, 200));
		await userEvent.keyboard("{Enter}");
		await vi.waitFor(() => expect(ytext.toString()).toBe("See #budget"));
	});

	it("previews the expansion of a shorthand line after the caret", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("todo Send minutes");
		const ghost = screen.container.querySelector(".cm-shorthand-ghost");
		expect(ghost?.textContent).toContain("Send minutes");
		expect(ghost?.getAttribute("aria-hidden")).toBe("true");
	});

	it("expands a shorthand line on Tab, as one step, and announces it", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("todo Send minutes");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).not.toMatch(/^todo Send/);
		expect(ytext.toString()).toContain("Send minutes");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent(m.source_editor_expanded());
	});

	it("expands on Mod-Enter as well", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("todo Ship it");
		await userEvent.keyboard("{Control>}{Enter}{/Control}");
		expect(ytext.toString()).toContain("Ship it");
		expect(ytext.toString()).not.toMatch(/^todo Ship/);
	});

	it("leaves a failed expansion as it is and says why, and Tab still moves the focus", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("todo status:nonsense Send minutes");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("todo status:nonsense Send minutes");
		const status = screen.getByRole("status").element();
		await vi.waitFor(() =>
			expect(status.textContent).toContain("cannot be expanded"),
		);
		expect(document.activeElement).not.toBe(contentOf(screen.container));
	});

	it("leaves Tab alone on a line that is not shorthand", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("plain words");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("plain words");
		expect(document.activeElement).not.toBe(contentOf(screen.container));
	});

	it("leaves Tab alone when the caret is inside a shorthand line, not at its end", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("todo Send minutes");
		await userEvent.keyboard("{ArrowLeft>7/}");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("todo Send minutes");
		expect(document.activeElement).not.toBe(contentOf(screen.container));
	});

	it("counts the problems of the text in the toolbar and opens them in the panel", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		ytext.insert(0, "```todo\n---\nstatus: nonsense\n---\n```\n");
		await expect
			.element(screen.getByRole("button", { name: /Problems \([1-9]\d*\)/ }))
			.toBeVisible();
		await userEvent.click(
			screen.getByRole("button", { name: /Problems \([1-9]\d*\)/ }),
		);
		await expect
			.element(screen.container.querySelector(".cm-panel-lint") as HTMLElement)
			.toBeVisible();
	});

	it("shows who wrote each part of the text when asked, and hides it again", async () => {
		const { ytext, awareness } = room("Written here");
		const spans: AuthorSpan[] = [
			{
				text: "Written",
				author: "Anna",
				at: Temporal.Instant.from("2026-12-10T08:30:00Z"),
			},
			{ text: " here", author: "Ben", at: null },
		];
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			loadAuthorship: async () => spans,
		});
		const toggle = screen.getByRole("button", {
			name: m.source_editor_authorship_show(),
		});
		await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
		await userEvent.click(toggle);
		await expect
			.element(
				screen.getByRole("button", { name: m.source_editor_authorship_hide() }),
			)
			.toHaveAttribute("aria-pressed", "true");
		const legend = screen
			.getByRole("list", { name: m.source_editor_authorship_legend() })
			.element();
		await vi.waitFor(() => expect(legend.textContent).toContain("Anna"));
		expect(
			screen.container.querySelectorAll(".cm-content .cm-author").length,
		).toBe(2);
		await expectNoAxeViolations(screen.container);
		// An expansion while the legend shows announces it; the legend is unchanged.
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("{Control>}{End}{/Control}\ntodo Read it");
		await userEvent.keyboard("{Tab}");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent(m.source_editor_expanded());
		expect(
			screen.container.querySelector(".source-editor-legend"),
		).not.toBeNull();
		await userEvent.click(
			screen.getByRole("button", { name: m.source_editor_authorship_hide() }),
		);
		expect(
			screen.container.querySelectorAll(".cm-content .cm-author").length,
		).toBe(0);
		expect(legendOf(screen.container).hidden).toBe(true);
	});

	it("shows no legend and no marks for a text with no recorded authors", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			loadAuthorship: async () => [],
		});
		await userEvent.click(
			screen.getByRole("button", { name: m.source_editor_authorship_show() }),
		);
		await expect
			.element(
				screen.getByRole("button", { name: m.source_editor_authorship_hide() }),
			)
			.toHaveAttribute("aria-pressed", "true");
		expect(
			screen.container.querySelectorAll(".source-editor-legend li"),
		).toHaveLength(0);
		expect(
			screen.container.querySelectorAll(".cm-content .cm-author"),
		).toHaveLength(0);
	});

	it("keeps the legend rows when the same authors are shown again", async () => {
		const { ytext, awareness } = room("Same author");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			loadAuthorship: async (): Promise<AuthorSpan[]> => [
				{ text: "Same", author: "Anna", at: null },
			],
		});
		const show = () =>
			screen
				.getByRole("button", { name: /authorship/ })
				.element() as HTMLElement;
		show().click();
		await vi.waitFor(() =>
			expect(legendOf(screen.container).hidden).toBe(false),
		);
		show().click();
		await vi.waitFor(() =>
			expect(legendOf(screen.container).hidden).toBe(true),
		);
		show().click();
		await vi.waitFor(() =>
			expect(legendOf(screen.container).hidden).toBe(false),
		);
		expect(
			screen.container.querySelectorAll(".source-editor-legend li"),
		).toHaveLength(1);
		expect(legendOf(screen.container).textContent).toContain("Anna");
	});

	it("updates the legend when the authors of a later loading differ", async () => {
		const { ytext, awareness } = room("Two authors");
		let loads = 0;
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
			loadAuthorship: async (): Promise<AuthorSpan[]> => {
				loads += 1;
				return [
					{ text: "Two", author: loads === 1 ? "Anna" : "Ben", at: null },
				];
			},
		});
		const show = () =>
			screen
				.getByRole("button", { name: /authorship/ })
				.element() as HTMLElement;
		show().click();
		await vi.waitFor(() =>
			expect(
				screen.container.querySelector(".source-editor-legend")?.textContent,
			).toContain("Anna"),
		);
		show().click();
		await vi.waitFor(() =>
			expect(legendOf(screen.container).hidden).toBe(true),
		);
		show().click();
		await vi.waitFor(() =>
			expect(
				screen.container.querySelector(".source-editor-legend")?.textContent,
			).toContain("Ben"),
		);
	});
});

describe("SourceEditor, read-only", () => {
	const user = { name: "Anna", color: "#2563eb" };

	it("takes no typing, no undo and no shorthand expansion, but shows the collaborators' changes", async () => {
		const { ytext, awareness } = room("Kept line\ntodo Send minutes");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user,
			readOnly: true,
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("{Control>}End{/Control}Typed");
		expect(ytext.toString()).toBe("Kept line\ntodo Send minutes");
		await userEvent.keyboard("{Control>}z{/Control}");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("Kept line\ntodo Send minutes");
		expect(ytext.toString()).not.toContain("Send minutes\n");
		// A change from another collaborator still arrives in the view.
		ytext.doc!.transact(() => ytext.insert(0, "From Ben "));
		await vi.waitFor(() =>
			expect(ytext.toString()).toMatch(/^From Ben Kept line/),
		);
		await vi.waitFor(() =>
			expect(contentOf(screen.container).textContent).toContain(
				"From Ben Kept line",
			),
		);
		// No ghost preview of the expansion in a read-only editor.
		expect(screen.container.querySelector(".cm-shorthand-ghost")).toBeNull();
		screen.unmount();
	});

	it("refuses a typed change of a locked agenda's headings and says so, keeps typing in the items, and shows the collaborators' changes", async () => {
		const { ytext, awareness } = room("## One\n\nbody\n");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user,
			agendaLock: { locked: true, override: false },
		});
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{Home}#");
		expect(ytext.toString()).toBe("## One\n\nbody\n");
		await expect
			.element(screen.getByText(m.agenda_lock_refused()))
			.toBeInTheDocument();

		await userEvent.keyboard("{ArrowDown}{ArrowDown}{End}more");
		expect(ytext.toString()).toBe("## One\n\nbodymore\n");

		// A change of the structure from a collaborator is kept whatever it is: the server checked it.
		ytext.doc!.transact(() => ytext.insert(0, "## Zero\n\n"));
		await vi.waitFor(() =>
			expect(ytext.toString()).toMatch(/^## Zero\n\n## One/),
		);
		screen.unmount();
	});

	it("follows a change of the agenda lock while the editor is open", async () => {
		const { ytext, awareness } = room("## One\n");
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user,
			agendaLock: { locked: true, override: false },
		});
		await screen.rerender({ agendaLock: { locked: true, override: true } });
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("{ArrowUp}{Home}#");
		expect(ytext.toString()).toBe("### One\n");
		screen.unmount();
	});

	it("is writable again when the page turns read-only off", async () => {
		const { ytext, awareness } = room();
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user,
			readOnly: true,
		});
		await screen.rerender({ readOnly: false });
		await userEvent.click(contentOf(screen.container));
		await userEvent.keyboard("Written");
		expect(ytext.toString()).toContain("Written");
		await screen.rerender({ readOnly: true });
		await userEvent.keyboard("Refused");
		expect(ytext.toString()).not.toContain("Refused");
		screen.unmount();
	});
});

describe("the tools of plugins in the source editor", () => {
	const show = async (extra: Record<string, unknown>) => {
		const { ytext, awareness } = room("One\n");
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({
					"editor.toolbar.insert": EditorTools,
					"editor.toolbar.extra": EditorTools,
				}),
				target: SourceEditor as never,
				props: {
					ytext,
					awareness,
					registry,
					lint,
					user: { name: "Anna", color: "#2563eb" },
					...extra,
				},
			},
		});
		return { screen, ytext };
	};

	it("shows them at the start and at the end of the toolbar, and lets them insert text", async () => {
		const { screen, ytext } = await show({ protocolId: "p-1" });
		const labels = [
			...screen.container.querySelectorAll(".source-editor-tools button"),
		].map((button) => button.textContent!.trim());
		expect(labels).toEqual([
			...["Add", "Force", "Mark", "Leave"],
			"Problems (0)",
			...["Add", "Force", "Mark", "Leave"],
		]);
		await screen.getByRole("button", { name: "Add" }).first().click();
		expect(ytext.toString()).toBe("One\n\nFrom p-1 in source\n");
		const mark = screen.getByRole("button", { name: "Mark" }).first();
		await expect.element(mark).toHaveAttribute("aria-pressed", "false");
		await mark.click();
		await expect.element(mark).toHaveAttribute("aria-pressed", "true");
		await expectNoAxeViolations(screen.container);
	});

	it("tells them that a read-only text cannot be changed", async () => {
		const { screen, ytext } = await show({ protocolId: "p-1", readOnly: true });
		await expect
			.element(screen.getByRole("button", { name: "Add" }).first())
			.toBeDisabled();
		await screen.getByRole("button", { name: "Force" }).first().click();
		expect(ytext.toString()).toBe("One\n");
	});

	it("has none without a protocol", async () => {
		const { screen } = await show({});
		expect(screen.getByRole("button", { name: "Add" }).query()).toBeNull();
	});
});

describe("SourceEditor, extended by plugins", () => {
	const attribute = (name: string) =>
		cmView.EditorView.contentAttributes.of({ [name]: "" });
	const show = (register: (editor: UiExtensions["editor"]) => void) => {
		const { ytext, awareness } = room("One\n");
		return render(Provide, {
			props: {
				runtime: runtimeWithEditor(register),
				target: SourceEditor as never,
				props: {
					ytext,
					awareness,
					registry,
					lint,
					user: { name: "Anna", color: "#2563eb" },
					protocolId: "p-1",
				},
			},
		});
	};

	it("adds what they bring, and leaves out what does not work", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		let context: EditorExtensionContext | undefined;
		const screen = await show((editor) => {
			editor.extension({
				source: async () => ({
					default: (given) => {
						context = given;
						return attribute("data-first");
					},
				}),
			});
			editor.extension({
				source: async () => ({ default: () => ({ not: "one" }) as never }),
			});
			editor.extension({
				source: async () => ({ default: () => attribute("data-last") }),
			});
		});
		const content = contentOf(screen.container as HTMLElement);
		await expect.element(content).toHaveAttribute("data-last");
		await expect.element(content).toHaveAttribute("data-first");
		expect(log).toHaveBeenCalledTimes(1);
		log.mockRestore();
		expect(context).toMatchObject({
			protocolId: "p-1",
			locale: "en",
			timeZone: "UTC",
		});
		expect(context!.isReadOnly()).toBe(false);
		await expect(callOf(context!)).resolves.toEqual([
			"acme:notes",
			"list",
			{ of: "p-1" },
		]);
		context!.announce("Said by a plugin");
		await expect
			.element(screen.getByText("Said by a plugin"))
			.toBeInTheDocument();
	});

	it("does not add an extension that arrives after the editor is gone", async () => {
		let arrive = () => {};
		const setup = vi.fn(() => attribute("data-late"));
		const screen = await show((editor) =>
			editor.extension({
				source: () =>
					new Promise((resolve) => {
						arrive = () => resolve({ default: setup });
					}),
			}),
		);
		const content = contentOf(screen.container as HTMLElement);
		await screen.unmount();
		arrive();
		await vi.waitFor(() => expect(setup).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(content.hasAttribute("data-late")).toBe(false);
	});
});
