/*
 * The front-matter form (ADR 0052) in Chromium: every kind of field is a control that reads and
 * shows its YAML value, an optional field that is left empty removes its key, required fields are
 * marked in text and in the control, the list hint is linked to its input, and the form is axe-clean.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import FieldProbe from "../../../../tests/helpers/plugin-client/FieldProbe.svelte";
import { formFieldsOf } from "#lib/syntax/frontmatter-edit.ts";
import { widgetMounter } from "./field-widget.svelte.ts";
import { PROTOCOL_FRONT_MATTER, visualSchemaFor } from "../bridge/schema.ts";
import {
	frontMatterData,
	frontMatterForm,
	frontMatterOf,
	protocolFrontMatterView,
	writeFrontMatterKey,
} from "./front-matter-form.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";

useLocale("en");

afterEach(() => {
	document.body.replaceChildren();
});

const schema = v.object({
	title: v.pipe(v.string(), v.minLength(1)),
	room: v.optional(v.picklist(["A", "B"])),
	seats: v.optional(v.number()),
	open: v.optional(v.boolean()),
	chairs: v.optional(v.array(v.string())),
	note: v.optional(v.string()),
});

/** Mounts a form of the schema, and returns it with the changes it reports. */
function mountForm(source: string) {
	const changes: [string, unknown][] = [];
	const form = frontMatterForm(formFieldsOf(schema), (key, value) => {
		changes.push([key, value]);
	});
	form.sync(source);
	const container = document.createElement("div");
	container.append(form.dom);
	document.body.append(container);
	return { form, container, changes };
}

/** The control of a field. */
function control<T extends HTMLElement>(
	container: HTMLElement,
	key: string,
): T {
	const found = container.querySelector<T>(`[data-key="${key}"]`);
	if (found === null) throw new Error(`no field ${key}`);
	return found;
}

/** Fires the change event a finished edit of a control fires. */
function change(input: HTMLElement): void {
	input.dispatchEvent(new Event("change"));
}

describe("frontMatterForm", () => {
	it("shows the YAML values of each kind of field", () => {
		const { container } = mountForm(
			'title: Annual\nroom: B\nseats: 12\nopen: true\nchairs:\n  - "@ada"\n  - "@grace"\nnote: Hello\n',
		);
		expect(control<HTMLInputElement>(container, "title").value).toBe("Annual");
		expect(control<HTMLSelectElement>(container, "room").value).toBe("B");
		expect(control<HTMLInputElement>(container, "seats").value).toBe("12");
		expect(control<HTMLInputElement>(container, "open").checked).toBe(true);
		expect(control<HTMLInputElement>(container, "chairs").value).toBe(
			"@ada, @grace",
		);
		expect(control<HTMLInputElement>(container, "note").value).toBe("Hello");
	});

	it("shows empty controls for keys the front matter lacks, and no value for a broken front matter", () => {
		const { container } = mountForm("[unclosed");
		expect(control<HTMLInputElement>(container, "title").value).toBe("");
		expect(control<HTMLSelectElement>(container, "room").value).toBe("");
		expect(control<HTMLInputElement>(container, "open").checked).toBe(false);
	});

	it("marks required fields in the text and on the control", () => {
		const { container } = mountForm("");
		const title = control<HTMLInputElement>(container, "title");
		expect(title.required).toBe(true);
		const label = container.querySelector("label[for='" + title.id + "']");
		expect(label?.querySelector(".visual-field-required")?.textContent).toBe(
			"required",
		);
		expect(control<HTMLInputElement>(container, "note").required).toBe(false);
	});

	it("reports each change with the value it reads, and removes an optional field that is left empty", () => {
		const { container, changes } = mountForm("title: Annual\n");
		const title = control<HTMLInputElement>(container, "title");
		title.value = "Budget";
		change(title);
		const room = control<HTMLSelectElement>(container, "room");
		room.value = "A";
		change(room);
		room.value = "";
		change(room);
		const seats = control<HTMLInputElement>(container, "seats");
		seats.value = "7";
		change(seats);
		seats.value = "";
		change(seats);
		const open = control<HTMLInputElement>(container, "open");
		open.checked = true;
		change(open);
		const chairs = control<HTMLInputElement>(container, "chairs");
		chairs.value = " @ada , , @grace ";
		change(chairs);
		chairs.value = " ";
		change(chairs);
		const note = control<HTMLInputElement>(container, "note");
		note.value = "   ";
		change(note);
		note.value = "Kept";
		change(note);
		expect(changes).toEqual([
			["title", "Budget"],
			["room", "A"],
			["room", undefined],
			["seats", 7],
			["seats", undefined],
			["open", true],
			["chairs", ["@ada", "@grace"]],
			["chairs", undefined],
			["note", undefined],
			["note", "Kept"],
		]);
	});

	it("keeps a required text that is left blank, so that lint reports it", () => {
		const { container, changes } = mountForm("");
		const title = control<HTMLInputElement>(container, "title");
		title.value = "  ";
		change(title);
		expect(changes).toEqual([["title", "  "]]);
	});

	it("keeps a required list that is left empty as an empty list", () => {
		const required = frontMatterForm(
			formFieldsOf(v.object({ chairs: v.array(v.string()) })),
			(key, value) => changes.push([key, value]),
		);
		const changes: [string, unknown][] = [];
		const container = document.createElement("div");
		container.append(required.dom);
		document.body.append(container);
		const chairs = control<HTMLInputElement>(container, "chairs");
		chairs.value = "";
		change(chairs);
		expect(changes).toEqual([["chairs", []]]);
	});

	it("links the list hint to the input that takes the values", () => {
		const { container } = mountForm("");
		const chairs = control<HTMLInputElement>(container, "chairs");
		const hint = container.querySelector(".visual-field-hint");
		expect(hint?.textContent).toBe("Separate the values with commas.");
		expect(chairs.getAttribute("aria-describedby")).toBe(hint?.id);
	});

	it("shows a change of the text in the controls, except the one that has the focus", () => {
		const { form, container } = mountForm("title: Annual\nseats: 3\n");
		const seats = control<HTMLInputElement>(container, "seats");
		seats.focus();
		form.sync("title: Budget\nseats: 9\n");
		expect(control<HTMLInputElement>(container, "title").value).toBe("Budget");
		expect(seats.value).toBe("3");
		seats.blur();
	});

	it("is axe-clean", async () => {
		const { container } = mountForm(
			'title: Annual\nroom: A\nchairs:\n  - "@ada"\n',
		);
		await expectNoAxeViolations(container);
	});
});

describe("frontMatterData", () => {
	it("reads a mapping and gives no values for anything else", () => {
		expect(frontMatterData("title: A")).toEqual({ title: "A" });
		expect(frontMatterData("")).toEqual({});
		expect(frontMatterData("  ")).toEqual({});
		expect(frontMatterData("- one")).toEqual({});
		expect(frontMatterData("[unclosed")).toEqual({});
	});
});

describe("writeFrontMatterKey", () => {
	const registry = createSyntaxRegistry([]);
	const { schema: visual } = visualSchemaFor(registry);
	const frontMatter = visual.nodes[PROTOCOL_FRONT_MATTER] as NonNullable<
		(typeof visual.nodes)[string]
	>;
	const node = frontMatter.create({ frontMatter: "title: A" });
	const doc = visual.nodes.doc?.create(null, [node]) as ProseNode;

	it("writes a change with the index and the text the node holds", () => {
		const writes: unknown[][] = [];
		const view = new EditorView(document.createElement("div"), {
			state: EditorState.create({ doc }),
		});
		writeFrontMatterKey(
			view,
			() => 0,
			(...args) => writes.push(args),
			"title",
			"B",
		);
		expect(writes).toEqual([[0, "title: A", "title", "B"]]);
		view.destroy();
	});

	it("writes nothing when the position of the node is not known or holds no node", () => {
		const writes: unknown[][] = [];
		const view = new EditorView(document.createElement("div"), {
			state: EditorState.create({ doc }),
		});
		const write = (...args: unknown[]) => writes.push(args);
		writeFrontMatterKey(view, () => undefined, write, "title", "B");
		writeFrontMatterKey(view, () => doc.content.size, write, "title", "B");
		expect(writes).toEqual([]);
		view.destroy();
	});

	it("reads a node's front matter as text, empty when it has none", () => {
		expect(frontMatterOf(node)).toBe("title: A");
		expect(frontMatterOf(frontMatter.create({ frontMatter: null }))).toBe("");
	});
});

describe("protocolFrontMatterView", () => {
	const registry = createSyntaxRegistry([]);
	const { schema: visual } = visualSchemaFor(registry);
	const frontMatter = visual.nodes[PROTOCOL_FRONT_MATTER] as NonNullable<
		(typeof visual.nodes)[string]
	>;
	const node = frontMatter.create({ frontMatter: "title: A" });
	const doc = visual.nodes.doc?.create(null, [node]) as ProseNode;

	it("updates its form for the same node type, and refuses another type", () => {
		const view = new EditorView(document.createElement("div"), {
			state: EditorState.create({ doc }),
		});
		const nodeView = protocolFrontMatterView(
			node,
			view,
			() => 0,
			() => {},
			schema,
		);
		expect(
			nodeView.update?.(
				frontMatter.create({ frontMatter: "title: B" }),
				[],
				undefined as never,
			),
		).toBe(true);
		expect(
			(nodeView.dom.querySelector('[data-key="title"]') as HTMLInputElement)
				.value,
		).toBe("B");
		expect(
			nodeView.update?.(
				visual.nodes.paragraph?.create() as ProseNode,
				[],
				undefined as never,
			),
		).toBe(false);
		view.destroy();
	});

	it("keeps the form's events to itself and leaves selection to the editor", () => {
		const view = new EditorView(document.createElement("div"), {
			state: EditorState.create({ doc }),
		});
		const nodeView = protocolFrontMatterView(
			node,
			view,
			() => 0,
			() => {},
			schema,
		);
		const title = nodeView.dom.querySelector(
			'[data-key="title"]',
		) as HTMLElement;
		expect(nodeView.stopEvent?.({ target: title } as unknown as Event)).toBe(
			true,
		);
		expect(
			nodeView.stopEvent?.({ target: document.body } as unknown as Event),
		).toBe(false);
		expect(nodeView.ignoreMutation?.({ type: "attributes" } as never)).toBe(
			true,
		);
		expect(nodeView.ignoreMutation?.({ type: "selection" } as never)).toBe(
			false,
		);
		view.destroy();
	});
});

describe("a plugin's control of a field", () => {
	const report = vi.fn();
	/** A form of one optional and one required field, whose first has the given control. */
	function formWith(component: unknown) {
		report.mockReset();
		const changes: [string, unknown][] = [];
		const mountWidget = widgetMounter(
			{ plugin: "acme:fields", component: component as never },
			{ protocolId: "p-1", locale: "en", timeZone: "UTC" },
			new Map([["from", "the editor"]]),
			report,
		);
		const form = frontMatterForm(
			formFieldsOf(
				v.object({ remind: v.optional(v.string()), title: v.string() }),
			),
			(key, value) => changes.push([key, value]),
			(key) => (key === "remind" ? mountWidget : undefined),
		);
		document.body.append(form.dom);
		const label = [...form.dom.querySelectorAll("label")].find((element) =>
			element.textContent!.startsWith("remind"),
		)!;
		return { form, changes, label };
	}

	it("stands in place of the generated one, follows the text and writes into it", async () => {
		const { form, changes, label } = formWith(FieldProbe);
		form.sync("remind: +10h\ntitle: A\n");
		const input = label.control as HTMLInputElement;
		expect(input.dataset.probe).toBe("acme:fields the editor p-1 en UTC false");
		expect(input.value).toBe("+10h");
		// The first value is there from the start.
		expect(input.dataset.first).toBe("+10h");
		form.sync("remind: +1d\ntitle: A\n");
		await tick();
		expect(input.value).toBe("+1d");
		input.value = "+2d";
		input.dispatchEvent(new Event("change", { bubbles: true }));
		expect(changes).toEqual([["remind", "+2d"]]);
		expect(control<HTMLInputElement>(form.dom, "title").value).toBe("A");
		form.destroy();
		await tick();
		expect(input.isConnected).toBe(false);
		expect(report).not.toHaveBeenCalled();
		form.dom.remove();
	});

	it("gives way to the generated one when it fails at once", async () => {
		const { form, changes, label } = formWith(FieldProbe);
		form.sync("remind: fail\n");
		await tick();
		const input = label.control as HTMLInputElement;
		expect(input).toBe(control(form.dom, "remind"));
		expect(input.value).toBe("fail");
		expect(report).toHaveBeenCalledWith("acme:fields", expect.any(Error));
		form.sync("remind: +1d\n");
		expect(input.value).toBe("+1d");
		input.value = "+2d";
		input.dispatchEvent(new Event("change"));
		expect(changes).toEqual([["remind", "+2d"]]);
		form.destroy();
		form.dom.remove();
	});

	it("gives way to the generated one when it fails later", async () => {
		const { form, label } = formWith(FieldProbe);
		form.sync("remind: +1d\n");
		form.sync("remind: fail\n");
		await tick();
		expect(label.control).toBe(control(form.dom, "remind"));
		expect(control<HTMLInputElement>(form.dom, "remind").value).toBe("fail");
		expect(report).toHaveBeenCalledTimes(1);
		form.destroy();
		form.dom.remove();
	});

	it("is gone with a form that never showed a value", () => {
		const { form } = formWith(FieldProbe);
		form.destroy();
		expect(form.dom.querySelector("[data-probe]")).toBeNull();
		form.dom.remove();
	});
});
