import type { RootContent } from "hast";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { icons } from "@tingbok/plugin-sdk/ui";
import { ATTACHMENT_BASE } from "#lib/attachments.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import HastNodes from "./HastNodes.svelte";

const image = (src: string, alt = "A plan"): RootContent => ({
	type: "element",
	tagName: "img",
	properties: { src, alt },
	children: [],
});

// An address nothing listens on: the browser tries to load the image, and the dev server never sees it.
const BASE = "http://127.0.0.1:1/protocols/p/attachments";
const context = new Map([[ATTACHMENT_BASE, BASE]]);

describe("images in the rendered text", () => {
	it("loads the attachment an image names through the protocol's route", async () => {
		const screen = await render(HastNodes, {
			props: { nodes: [image("my%20plan.png")] },
			context,
		});
		const img = screen.getByRole("img", { name: "A plan" });
		await expect.element(img).toHaveAttribute("src", `${BASE}/my%20plan.png`);
	});

	it("shows only the alternative text of an external image, and fetches nothing", async () => {
		const screen = await render(HastNodes, {
			props: {
				nodes: [image("https://example.org/a.png"), image("a/b.png", "")],
			},
			context,
		});
		expect(screen.container.querySelector("img")).toBeNull();
		expect(screen.container.textContent).toBe("A plan");
	});

	it("shows only the alternative text where the page has no attachments", async () => {
		const screen = await render(HastNodes, { nodes: [image("plan.png")] });
		expect(screen.container.querySelector("img")).toBeNull();
		expect(screen.container.textContent).toBe("A plan");
	});

	it("shows an image without alternative text, and an external one as empty text", async () => {
		const screen = await render(HastNodes, {
			props: {
				nodes: [
					{
						type: "element",
						tagName: "img",
						properties: { src: "plan.png" },
						children: [],
					},
					{
						type: "element",
						tagName: "img",
						properties: { src: "https://example.org/a.png" },
						children: [],
					},
				],
			},
			context,
		});
		expect(screen.container.querySelector("img")?.getAttribute("alt")).toBe("");
		expect(screen.container.textContent).toBe("");
	});

	it("treats an image without a source as external", async () => {
		const node: RootContent = {
			type: "element",
			tagName: "img",
			properties: {},
			children: [],
		};
		const screen = await render(HastNodes, {
			props: { nodes: [node] },
			context,
		});
		expect(screen.container.querySelector("img")).toBeNull();
	});
});

describe("links in the rendered text", () => {
	const text = (value: string): RootContent => ({ type: "text", value });
	const element = (
		tagName: string,
		...children: RootContent[]
	): Extract<RootContent, { type: "element" }> => ({
		type: "element",
		tagName,
		properties: tagName === "a" ? { href: "#x" } : {},
		children: children as Extract<RootContent, { type: "element" }>["children"],
	});
	const link = element("a", text("x"));

	it("gives a link that stands alone the target size of each pointer", async () => {
		const screen = await render(HastNodes, {
			nodes: [element("p", link), element("p", element("strong", link))],
		});
		const links = screen.getByRole("link").elements();
		expect(links).toHaveLength(2);
		await forEachPointer(async (mode) => {
			for (const one of links) {
				const { width, height } = one.getBoundingClientRect();
				const min = mode === "coarse" ? 44 : 24;
				expect(width).toBeGreaterThanOrEqual(min);
				expect(height).toBeGreaterThanOrEqual(min);
			}
		});
	});

	it("leaves a link inside a sentence in the line, also within emphasis", async () => {
		const screen = await render(HastNodes, {
			nodes: [element("p", text("See "), link, text("."), element("em", link))],
		});
		for (const one of screen.getByRole("link").elements())
			expect(getComputedStyle(one).display).toBe("inline");
	});
});

describe("the status of a task", () => {
	const status = (properties: object): RootContent => ({
		type: "element",
		tagName: "span",
		properties: { className: ["task-status"], ...properties },
		children: [{ type: "text", value: "Done" }],
	});

	it("shows its label, with its icon when it has one", async () => {
		await forEachPointer(async () => {
			const screen = await render(HastNodes, {
				nodes: [status({ dataIcon: "square-check" }), status({})],
			});
			expect(screen.container.textContent!.replace(/\s+/g, " ").trim()).toBe(
				"Done Done",
			);
			const paths = [...screen.container.querySelectorAll("svg path")];
			expect(paths.map((path) => path.getAttribute("d"))).toEqual([
				icons["square-check"],
			]);
			await expectNoAxeViolations(screen.container);
			await screen.unmount();
		});
	});
});
