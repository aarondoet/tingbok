import type { RootContent } from "hast";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { ATTACHMENT_BASE } from "#lib/attachments.ts";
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
