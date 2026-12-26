import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import Icon from "./Icon.svelte";
import { icons } from "./icons.ts";

const drawn = (container: Element) =>
	container.querySelector("path")?.getAttribute("d");

describe("Icon", () => {
	it("draws an icon of the set, hidden from screen readers", async () => {
		const { container } = await render(Icon, { name: "star", class: "size-6" });
		expect(drawn(container)).toBe(icons.star);
		const svg = container.querySelector("svg")!;
		expect(svg.getAttribute("aria-hidden")).toBe("true");
		expect(svg.classList).toContain("size-6");
	});

	it("draws path data, and nothing at all for an unknown name", async () => {
		const screen = await render(Icon, { name: "M2 2h12v12H2z" });
		expect(drawn(screen.container)).toBe("M2 2h12v12H2z");
		await screen.rerender({ name: "sparkles" });
		expect(screen.container.querySelector("svg")).toBeNull();
		expect(screen.container.textContent).toBe("");
	});
});
