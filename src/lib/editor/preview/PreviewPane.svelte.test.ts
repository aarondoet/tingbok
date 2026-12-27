import * as Y from "@y/y";
import { afterEach, describe, expect, it } from "vitest";
import { tick } from "svelte";
import { render } from "vitest-browser-svelte";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import "../../../app.css";
import { createFoldStore } from "../fold.svelte.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import PreviewPane from "./PreviewPane.svelte";
import RendererProbe from "../../../../tests/helpers/RendererProbe.svelte";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import { runtimeWithSlots } from "../../../../tests/helpers/plugin-client/slots.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import Wrap from "../../../../tests/helpers/plugin-client/Wrap.svelte";
import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import * as v from "valibot";
import { createPublicFolds } from "./public-folds.svelte.ts";
import { PREVIEW_DELAY_MS } from "./debounce.ts";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

const registry = createSyntaxRegistry([]);

const TEXT = [
	"## One",
	"",
	"Line of one",
	"",
	"### Sub",
	"",
	"Inside the sub",
	"",
	"## Two",
	"",
	"Line of two",
	"",
].join("\n");

/** A protocol text with its fold state, as the page makes them. */
function protocol(text = TEXT) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	return {
		ytext,
		folds: createFoldStore(ytext, registry),
		publicFolds: createPublicFolds(),
	};
}

describe("PreviewPane", () => {
	it("shows what plugins add to each agenda item, but not in the public version", async () => {
		const { ytext, folds, publicFolds } = protocol();
		const show = (extra: Record<string, unknown>) =>
			render(Provide, {
				props: {
					runtime: runtimeWithSlots({ "agenda.item.actions": PropsProbe }),
					target: PreviewPane as never,
					props: {
						protocolId: "protocol-1",
						ytext,
						registry,
						locale: "en",
						timeZone: "UTC",
						folds,
						publicFolds,
						publicView: false,
						...extra,
					},
				},
			});
		const shown = (container: Element) =>
			[...container.querySelectorAll("[data-props]")].map((probe) =>
				JSON.parse(probe.textContent!),
			);
		const item = { protocolId: "protocol-1", canEdit: true };
		const editing = await show({ canEdit: true });
		expect(shown(editing.container)).toEqual([
			{ ...item, anchor: "one", title: "One" },
			{ ...item, anchor: "two", title: "Two" },
		]);
		editing.unmount();
		// Without word about the right, plugins are told that the text cannot be changed.
		const reading = await show({});
		expect(shown(reading.container)[0]).toMatchObject({ canEdit: false });
		reading.unmount();
		const publicly = await show({ publicView: true });
		expect(shown(publicly.container)).toEqual([]);
	});

	it("renders headings, paragraphs and the text of a block", async () => {
		const { ytext, folds, publicFolds } = protocol(
			"## Budget\n\nSome **bold** text\n\n```unknown\nraw body\n```\n",
		);
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		await expect
			.element(
				screen.getByRole("button", { name: "Collapse agenda item: Budget" }),
			)
			.toBeInTheDocument();
		expect(screen.container.querySelector("strong")?.textContent).toBe("bold");
		expect(screen.container.querySelector("pre")?.textContent).toContain(
			"raw body",
		);
	});

	it("shows the empty state for an empty protocol", async () => {
		const { ytext, folds, publicFolds } = protocol("");
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		await expect
			.element(
				screen.getByText("The preview is empty: the protocol has no text yet."),
			)
			.toBeInTheDocument();
	});

	it("collapses an agenda item in the shared fold state, hiding its section and showing the summary", async () => {
		const { ytext, folds, publicFolds } = protocol();
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		const toggle = screen.getByRole("button", {
			name: "Collapse agenda item: One",
		});
		await toggle.click();
		expect(folds.collapsedStarts()).toEqual([0]);
		const button = screen.getByRole("button", {
			name: "Expand agenda item: One",
		});
		await expect.element(button).toHaveAttribute("aria-expanded", "false");
		expect(screen.container.textContent).not.toContain("Line of one");
		expect(
			screen.container.querySelector(".preview-summary")?.textContent,
		).toContain("1 subheading hidden");
		expect(screen.container.textContent).toContain("Line of two");
	});

	it("names a subheading's toggle as a subheading, and expands it again", async () => {
		const { ytext, folds, publicFolds } = protocol();
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		await screen
			.getByRole("button", { name: "Collapse subheading: Sub" })
			.click();
		expect(folds.collapsedStarts()).toEqual([TEXT.indexOf("### Sub")]);
		await screen
			.getByRole("button", { name: "Expand subheading: Sub" })
			.click();
		expect(folds.collapsedStarts()).toEqual([]);
	});

	it("mounts a plugin's renderer with the block's lang, source, attributes and body", async () => {
		const blockRegistry = createSyntaxRegistry([
			{
				pluginId: "test:todos",
				contribution: {
					lang: "todo",
					bare: "markdown",
					body: "markdown",
					schema: v.object({ status: v.optional(v.string(), "open") }),
				},
			},
		]);
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, "```todo\n---\nstatus: done\n---\nCall the venue\n```\n");
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry: blockRegistry,
			locale: "en",
			timeZone: "UTC",
			folds: createFoldStore(ytext, blockRegistry),
			publicFolds: createPublicFolds(),
			publicView: false,
			renderer: (lang: string) =>
				lang === "todo"
					? { plugin: "test:todos" as const, component: RendererProbe }
					: undefined,
		});
		expect(screen.container.querySelector("[data-probe]")?.textContent).toBe(
			"todo|done|Call the venue|```todo\n---\nstatus: done\n---\nCall the venue\n```",
		);
	});

	it("mounts what plugins add in the block actions slot of the block's lang", async () => {
		const runtime = new ClientRuntime([
			{
				id: "test:actions",
				version: "1.0.0",
				manifest: {
					id: "test:actions",
					version: "1.0.0",
				} as unknown as PluginManifest,
				entry: defineClient((ctx) => {
					ctx.ui.slot("block.actions:todo", RendererProbe);
					ctx.ui.slot("block.actions:other", Wrap);
				}),
			},
		]);
		const blockRegistry = createSyntaxRegistry([
			{
				pluginId: "test:todos",
				contribution: {
					lang: "todo",
					bare: "markdown",
					body: "markdown",
					schema: v.object({}),
				},
			},
		]);
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, "```todo\nCall the venue\n```\n");
		const screen = await render(Provide, {
			props: {
				runtime,
				target: PreviewPane,
				props: {
					protocolId: "protocol-1",
					ytext,
					registry: blockRegistry,
					locale: "en",
					timeZone: "UTC",
					folds: createFoldStore(ytext, blockRegistry),
					publicFolds: createPublicFolds(),
					publicView: false,
				},
			},
		});
		expect(screen.container.querySelectorAll("[data-probe]")).toHaveLength(1);
		expect(screen.container.querySelector("[data-probe]")?.textContent).toBe(
			"todo|undefined|Call the venue|```todo\nCall the venue\n```",
		);
		await expectNoAxeViolations(screen.container);
	});

	it("follows folds made in the editing panes", async () => {
		const { ytext, folds, publicFolds } = protocol();
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		folds.setCollapsed(TEXT.indexOf("## Two"), true);
		await tick();
		expect(screen.container.textContent).not.toContain("Line of two");
		folds.expandAll();
		await tick();
		expect(screen.container.textContent).toContain("Line of two");
	});

	it("renders the public version with its own folds (View as public)", async () => {
		const text =
			"## Plan\n\nPublic line\n\n## Secret {internal}\n\nTOP-SECRET-LINE\n";
		const { ytext, folds, publicFolds } = protocol(text);
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: true,
		});
		expect(screen.container.textContent).not.toContain("TOP-SECRET-LINE");
		await screen
			.getByRole("button", { name: "Collapse agenda item: Plan" })
			.click();
		expect(publicFolds.starts.size).toBe(1);
		expect(folds.collapsedStarts()).toEqual([]);
		expect(screen.container.textContent).not.toContain("Public line");
	});

	it("updates after the 150 ms delay, not at once", async () => {
		const { ytext, folds, publicFolds } = protocol("## One\n\nFirst\n");
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		ytext.insert(ytext.length, "Second\n");
		await tick();
		expect(screen.container.textContent).not.toContain("Second");
		// Real time: the component's delay uses the browser's timers. The margin keeps this from flaking.
		await new Promise((done) => setTimeout(done, PREVIEW_DELAY_MS * 3));
		await tick();
		expect(screen.container.textContent).toContain("Second");
	});

	it("hides the front matter of the protocol", async () => {
		const { ytext, folds, publicFolds } = protocol(
			"---\ntitle: Secret board\n---\n\n## Plan\n\nText\n",
		);
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		expect(screen.container.textContent).not.toContain("Secret board");
		expect(screen.container.textContent).toContain("Text");
	});

	it("shows the title as text, without a toggle", async () => {
		const { ytext, folds, publicFolds } = protocol("# Title\n\nText\n");
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		expect(screen.container.querySelector("h1")?.textContent).toBe("Title");
		expect(screen.container.querySelector(".preview-toggle")).toBeNull();
	});

	it("shows a block of a registered type without a renderer as its label and body", async () => {
		const blockRegistry = createSyntaxRegistry([
			{
				pluginId: "test:todos",
				contribution: {
					lang: "todo",
					bare: "markdown",
					body: "markdown",
					schema: v.object({}),
				},
			},
		]);
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, "```todo\nCall the venue\n```\n");
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry: blockRegistry,
			locale: "en",
			timeZone: "UTC",
			folds: createFoldStore(ytext, blockRegistry),
			publicFolds: createPublicFolds(),
			publicView: false,
		});
		expect(
			screen.container.querySelector(".preview-block-label")?.textContent,
		).toBe("todo block");
		expect(screen.container.querySelector("pre")?.textContent).toContain(
			"Call the venue",
		);
	});

	it("marks a collapsed section that holds internal parts with the Internal chip", async () => {
		const { ytext, folds, publicFolds } = protocol(
			"## Plan\n\nLine\n\n```internal\nSecret\n```\n",
		);
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		await screen
			.getByRole("button", { name: "Collapse agenda item: Plan" })
			.click();
		expect(screen.container.querySelector(".preview-chip")?.textContent).toBe(
			"Internal",
		);
	});

	it("has no accessibility violations in either theme", async () => {
		const { ytext, folds, publicFolds } = protocol(
			"## One\n\nLine\n\n### Sub\n\nInside\n\n```unknown\nbody\n```\n",
		);
		const screen = await render(PreviewPane, {
			protocolId: "protocol-1",
			ytext,
			registry,
			locale: "en",
			timeZone: "UTC",
			folds,
			publicFolds,
			publicView: false,
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		folds.setCollapsed(0, true);
		await tick();
		await expectNoAxeViolations(screen.container);
	});
});
